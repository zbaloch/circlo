/**
 * Metadata removal before anything is encrypted and uploaded (PLAN.md Phase 7: "strip EXIF/GPS"). Byte-level and
 * dependency-free so it's testable and doesn't rely on undocumented behaviour of image/video libraries.
 */

const APP1 = 0xe1; // EXIF and XMP: camera, time, GPS location
const APP13 = 0xed; // IPTC / Photoshop: names, captions, places
const COM = 0xfe; // free-text comments

/** Returns a copy of the JPEG without APP1, APP13 and comment segments. Throws if the input isn't a JPEG. */
export function stripJpegMetadata(input: Uint8Array): Uint8Array {
  if (input.length < 4 || input[0] !== 0xff || input[1] !== 0xd8) throw new Error('not a JPEG');
  const out: number[] = [0xff, 0xd8];
  let i = 2;
  while (i + 4 <= input.length) {
    if (input[i] !== 0xff) throw new Error('malformed JPEG');
    const marker = input[i + 1];
    if (marker === 0xd9) break; // EOI without image data
    if (marker === 0xda) {
      // Start of scan: the rest is entropy-coded image data (plus EOI); copy as is.
      for (let j = i; j < input.length; j++) out.push(input[j]);
      return Uint8Array.from(out);
    }
    if ((marker >= 0xd0 && marker <= 0xd7) || marker === 0x01) {
      out.push(0xff, marker);
      i += 2;
      continue;
    }
    const len = (input[i + 2] << 8) | input[i + 3];
    if (len < 2 || i + 2 + len > input.length) throw new Error('malformed JPEG');
    if (marker !== APP1 && marker !== APP13 && marker !== COM) {
      for (let j = i; j < i + 2 + len; j++) out.push(input[j]);
    }
    i += 2 + len;
  }
  out.push(0xff, 0xd9);
  return Uint8Array.from(out);
}

/** True if any metadata segment remains (used as a final check before upload). */
export function jpegHasMetadata(input: Uint8Array): boolean {
  let i = 2;
  while (i + 4 <= input.length && input[i] === 0xff) {
    const marker = input[i + 1];
    if (marker === 0xda || marker === 0xd9) return false;
    if ((marker >= 0xd0 && marker <= 0xd7) || marker === 0x01) {
      i += 2;
      continue;
    }
    if (marker === APP1 || marker === APP13 || marker === COM) return true;
    i += 2 + ((input[i + 2] << 8) | input[i + 3]);
  }
  return false;
}

/** Random-access file I/O, so large videos are never loaded whole into memory. */
export interface BoxIO {
  size(): number;
  read(offset: number, length: number): Uint8Array;
  write(offset: number, bytes: Uint8Array): void;
}

const FREE = [0x66, 0x72, 0x65, 0x65]; // 'free'
const NEUTRALIZE = new Set(['udta', 'meta']); // user data / metadata: where phones store location and device info
const CONTAINERS = new Set(['moov', 'trak']);

function u32(b: Uint8Array, o: number) {
  return ((b[o] << 24) >>> 0) + (b[o + 1] << 16) + (b[o + 2] << 8) + b[o + 3];
}

function walk(io: BoxIO, start: number, end: number, depth: number, onBox: (type: string, offset: number, size: number, header: number) => void) {
  let offset = start;
  while (offset + 8 <= end) {
    const h = io.read(offset, 16);
    let size = u32(h, 0);
    const type = String.fromCharCode(h[4], h[5], h[6], h[7]);
    let header = 8;
    if (size === 1) {
      size = u32(h, 8) * 2 ** 32 + u32(h, 12);
      header = 16;
    } else if (size === 0) {
      size = end - offset;
    }
    if (size < header || offset + size > end) throw new Error('malformed MP4');
    onBox(type, offset, size, header);
    if (CONTAINERS.has(type) && depth < 2) walk(io, offset + header, offset + size, depth + 1, onBox);
    offset += size;
  }
}

const WIPE_CHUNK = 64 * 1024;

/**
 * Turns every `udta`/`meta` box inside `moov` and its tracks into a zero-filled `free` box, in place. Sizes and
 * offsets are unchanged, so the video still plays (players skip `free` boxes), and the location/device bytes are gone
 * rather than merely hidden. Returns how many boxes were neutralized.
 */
export function neutralizeMp4Metadata(io: BoxIO): number {
  const found: { offset: number; size: number; header: number }[] = [];
  walk(io, 0, io.size(), 0, (type, offset, size, header) => {
    if (NEUTRALIZE.has(type)) found.push({ offset, size, header });
  });
  for (const box of found) {
    io.write(box.offset + 4, Uint8Array.from(FREE));
    for (let at = box.offset + box.header; at < box.offset + box.size; at += WIPE_CHUNK) {
      io.write(at, new Uint8Array(Math.min(WIPE_CHUNK, box.offset + box.size - at)));
    }
  }
  return found.length;
}

// ---------- GIF ----------
// Animated GIFs are uploaded as they are (re-encoding would keep only the first frame), minus what can carry
// personal details: comments, and application blocks such as XMP (which can hold a place or a name) or ICC data.
// Kept: frames, their timing (graphic control) and plain-text blocks, and the loop setting (NETSCAPE2.0, ANIMEXTS1.0).

const GIF_LOOP_APPS = new Set(['NETSCAPE2.0', 'ANIMEXTS1.0']);

/** Whether the bytes start like a GIF ("GIF87a" or "GIF89a"). */
export function isGif(b: Uint8Array): boolean {
  return b.length >= 6 && b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x38 && (b[4] === 0x37 || b[4] === 0x39) && b[5] === 0x61;
}

/** Walks a GIF's blocks and returns the kept pieces and how many extension blocks were dropped. Throws if malformed. */
function walkGif(input: Uint8Array): { kept: Uint8Array[]; dropped: number } {
  if (!isGif(input) || input.length < 13) throw new Error('not a GIF');
  const len = input.length;
  const table = (flags: number) => (flags & 0x80 ? 3 * (1 << ((flags & 7) + 1)) : 0);
  // Past a run of sub-blocks (size byte, data) to just after its 0 terminator.
  const subBlocks = (j: number) => {
    for (;;) {
      if (j >= len) throw new Error('truncated GIF');
      const n = input[j];
      j += 1 + n;
      if (n === 0) return j;
    }
  };
  let i = 13 + table(input[10]);
  if (i > len) throw new Error('truncated GIF');
  const kept: Uint8Array[] = [input.subarray(0, i)];
  let dropped = 0;
  while (i < len) {
    const b = input[i];
    if (b === 0x3b) {
      kept.push(input.subarray(i, i + 1));
      return { kept, dropped };
    }
    if (b === 0x21) {
      if (i + 2 > len) throw new Error('truncated GIF');
      const label = input[i + 1];
      let app = '';
      if (label === 0xff) {
        const size = input[i + 2];
        app = String.fromCharCode(...input.subarray(i + 3, i + 3 + size));
      }
      const end = subBlocks(i + 2);
      const keep = label === 0xf9 || label === 0x01 || (label === 0xff && GIF_LOOP_APPS.has(app));
      if (keep) kept.push(input.subarray(i, end));
      else dropped++;
      i = end;
      continue;
    }
    if (b === 0x2c) {
      if (i + 11 > len) throw new Error('truncated GIF');
      const end = subBlocks(i + 10 + table(input[i + 9]) + 1); // descriptor, local colour table, LZW code size, data
      kept.push(input.subarray(i, end));
      i = end;
      continue;
    }
    throw new Error('malformed GIF');
  }
  throw new Error('truncated GIF');
}

/** Returns a copy of the GIF without comments and application data other than the loop setting. */
export function stripGifMetadata(input: Uint8Array): Uint8Array<ArrayBuffer> {
  const { kept } = walkGif(input);
  const out = new Uint8Array(kept.reduce((n, k) => n + k.length, 0));
  let at = 0;
  for (const k of kept) {
    out.set(k, at);
    at += k.length;
  }
  return out;
}

/** True if a GIF still has blocks `stripGifMetadata` would remove. */
export function gifHasMetadata(input: Uint8Array): boolean {
  return walkGif(input).dropped > 0;
}
