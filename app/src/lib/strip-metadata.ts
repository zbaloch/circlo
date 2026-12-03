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
const NEUTRALIZE_TOP = new Set(['uuid']); // vendor boxes at the top, such as XMP from Adobe and cameras, which can hold GPS
const CONTAINERS = new Set(['moov', 'trak']);

function u32(b: Uint8Array, o: number) {
  return ((b[o] << 24) >>> 0) + (b[o + 1] << 16) + (b[o + 2] << 8) + b[o + 3];
}

type BoxVisitor = (type: string, offset: number, size: number, header: number, depth: number) => void;

function walk(io: BoxIO, start: number, end: number, depth: number, onBox: BoxVisitor) {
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
    onBox(type, offset, size, header, depth);
    if (CONTAINERS.has(type) && depth < 2) walk(io, offset + header, offset + size, depth + 1, onBox);
    offset += size;
  }
}

/** The metadata boxes `neutralizeMp4Metadata` wipes: `udta`/`meta` at the top, in `moov` and its tracks, and top-level `uuid`. */
function mp4MetadataBoxes(io: BoxIO) {
  const found: { offset: number; size: number; header: number }[] = [];
  walk(io, 0, io.size(), 0, (type, offset, size, header, depth) => {
    if (NEUTRALIZE.has(type) || (depth === 0 && NEUTRALIZE_TOP.has(type))) found.push({ offset, size, header });
  });
  return found;
}

const WIPE_CHUNK = 64 * 1024;

/**
 * Turns every `udta`/`meta` box (top level, inside `moov` and its tracks) and every top-level `uuid` box into a
 * zero-filled `free` box, in place. Sizes and offsets are unchanged, so the video still plays (players skip `free`
 * boxes), and the location/device bytes are gone rather than merely hidden. Returns how many boxes were neutralized.
 */
export function neutralizeMp4Metadata(io: BoxIO): number {
  const found = mp4MetadataBoxes(io);
  for (const box of found) {
    io.write(box.offset + 4, Uint8Array.from(FREE));
    for (let at = box.offset + box.header; at < box.offset + box.size; at += WIPE_CHUNK) {
      io.write(at, new Uint8Array(Math.min(WIPE_CHUNK, box.offset + box.size - at)));
    }
  }
  return found.length;
}

/** True if any box `neutralizeMp4Metadata` would wipe is still there (a final check before upload). Throws if malformed. */
export function mp4HasMetadata(io: BoxIO): boolean {
  return mp4MetadataBoxes(io).length > 0;
}

/** A BoxIO over bytes already in memory (the web app, which has the whole picked file as an ArrayBuffer). */
export function memoryBoxIO(bytes: Uint8Array): BoxIO {
  return {
    size: () => bytes.length,
    read: (offset, length) => bytes.subarray(offset, Math.min(offset + length, bytes.length)),
    write: (offset, data) => {
      if (offset < 0 || offset + data.length > bytes.length) throw new Error('write past end');
      bytes.set(data, offset);
    },
  };
}

// ---------- WebM ----------
// WebM (Matroska) keeps free-form metadata in Tags (encoder, dates, and sometimes a place such as RECORDING_LOCATION),
// attached files in Attachments, and a title in Info. Each is overwritten in place with an EBML Void element of the same
// size, as Matroska's own editors do, so every offset (SeekHead, Cues) stays valid and players skip the Void. Seek
// entries that pointed at them are voided too, and so is the CRC-32 of a section whose children changed.

const EBML_HEADER = 0x1a45dfa3;
const SEGMENT = 0x18538067;
const SEEK_HEAD = 0x114d9b74;
const SEEK = 0x4dbb;
const SEEK_ID = 0x53ab;
const INFO = 0x1549a966;
const TITLE = 0x7ba9;
const CLUSTER = 0x1f43b675;
const TAGS = 0x1254c367;
const ATTACHMENTS = 0x1941a469;
const CRC32 = 0xbf;
const VOID = 0xec;
const WEBM_DROP = new Set([TAGS, ATTACHMENTS]);
type Ebml = { id: number; start: number; dataStart: number; end: number | null };

function ebmlId(b: Uint8Array, o: number): { id: number; len: number } {
  if (o >= b.length) throw new Error('truncated WebM');
  const first = b[o];
  let len = 1;
  while (len <= 4 && !(first & (0x80 >> (len - 1)))) len++;
  if (len > 4 || o + len > b.length) throw new Error('malformed WebM');
  let id = 0;
  for (let i = 0; i < len; i++) id = id * 256 + b[o + i];
  return { id, len };
}

function ebmlElement(b: Uint8Array, o: number, end: number): Ebml {
  const { id, len: idLen } = ebmlId(b, o);
  const at = o + idLen;
  if (at >= end) throw new Error('truncated WebM');
  const first = b[at];
  let len = 1;
  while (len <= 8 && !(first & (0x80 >> (len - 1)))) len++;
  if (len > 8 || at + len > end) throw new Error('malformed WebM');
  const marker = 0x80 >> (len - 1);
  let size = first & (marker - 1);
  let unknown = size === marker - 1;
  for (let i = 1; i < len; i++) {
    unknown &&= b[at + i] === 0xff;
    size = size * 256 + b[at + i];
  }
  const dataStart = at + len;
  if (unknown) return { id, start: o, dataStart, end: null };
  if (!Number.isSafeInteger(size) || dataStart + size > end) throw new Error('malformed WebM');
  return { id, start: o, dataStart, end: dataStart + size };
}

/** The children of an element with a known size. */
function ebmlChildren(b: Uint8Array, parent: Ebml): Ebml[] {
  const out: Ebml[] = [];
  for (let o = parent.dataStart; o < parent.end!; ) {
    const el = ebmlElement(b, o, parent.end!);
    if (el.end === null) throw new Error('malformed WebM');
    out.push(el);
    o = el.end;
  }
  return out;
}

/** Overwrites [start, end) with one zero-filled Void element of exactly that length. */
function writeVoid(b: Uint8Array, start: number, end: number) {
  const total = end - start;
  for (let s = 1; s <= 8; s++) {
    const data = total - 1 - s;
    if (data < 0 || data > 2 ** (7 * s) - 2) continue;
    b.fill(0, start, end);
    b[start] = VOID;
    let v = data;
    for (let i = s; i >= 1; i--) {
      b[start + i] = v % 256;
      v = Math.floor(v / 256);
    }
    b[start + 1] |= 0x80 >> (s - 1);
    return;
  }
  throw new Error('malformed WebM');
}

/** Voids the children of `parent` that match, and its CRC-32 if any did. Returns how many matched. */
function voidChildren(b: Uint8Array, parent: Ebml, wipe: boolean, match: (child: Ebml) => boolean): number {
  const children = ebmlChildren(b, parent);
  const hits = children.filter(match);
  if (wipe && hits.length > 0) for (const c of [...hits, ...children.filter((c) => c.id === CRC32)]) writeVoid(b, c.start, c.end!);
  return hits.length;
}

function seeksToDropped(b: Uint8Array, seek: Ebml): boolean {
  return ebmlChildren(b, seek).some((c) => {
    if (c.id !== SEEK_ID) return false;
    let id = 0;
    for (let i = c.dataStart; i < c.end!; i++) id = id * 256 + b[i];
    return WEBM_DROP.has(id);
  });
}

function webmMetadata(b: Uint8Array, wipe: boolean): number {
  const head = ebmlElement(b, 0, b.length);
  if (head.id !== EBML_HEADER || head.end === null) throw new Error('not a WebM');
  let found = 0;
  for (let o = head.end; o < b.length; ) {
    const top = ebmlElement(b, o, b.length);
    const end = top.end ?? b.length;
    if (top.id === SEGMENT) {
      for (let p = top.dataStart; p < end; ) {
        const el = ebmlElement(b, p, end);
        if (el.end === null) {
          // A Cluster written without a size (a live recording): read on through its blocks, which never hold the
          // elements looked for here, until the next Segment-level element.
          if (el.id !== CLUSTER) throw new Error('malformed WebM');
          p = el.dataStart;
          continue;
        }
        if (WEBM_DROP.has(el.id)) {
          found++;
          if (wipe) writeVoid(b, el.start, el.end);
        } else if (el.id === INFO) {
          found += voidChildren(b, el, wipe, (c) => c.id === TITLE);
        } else if (el.id === SEEK_HEAD) {
          found += voidChildren(b, el, wipe, (c) => c.id === SEEK && seeksToDropped(b, c));
        }
        p = el.end;
      }
    } else if (top.end === null) {
      throw new Error('malformed WebM');
    }
    o = end;
  }
  return found;
}

/**
 * Overwrites a WebM's Tags, Attachments and title (and the Seek entries and checksums that referred to them) with Void
 * elements of the same size, in place. The size and every offset are unchanged. Returns how many were found. Throws if
 * the bytes aren't a WebM it can read through, so nothing unchecked is uploaded.
 */
export function neutralizeWebmMetadata(bytes: Uint8Array): number {
  return webmMetadata(bytes, true);
}

/** True if a WebM still has anything `neutralizeWebmMetadata` would void. Throws if malformed. */
export function webmHasMetadata(bytes: Uint8Array): boolean {
  return webmMetadata(bytes, false) > 0;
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
