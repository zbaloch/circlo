import {
  gifHasMetadata,
  isGif,
  jpegHasMetadata,
  memoryBoxIO,
  mp4HasMetadata,
  neutralizeMp4Metadata,
  neutralizeWebmMetadata,
  stripGifMetadata,
  stripJpegMetadata,
  webmHasMetadata,
  type BoxIO,
} from '@/lib/strip-metadata';

const seg = (marker: number, payload: number[]) => [0xff, marker, (payload.length + 2) >> 8, (payload.length + 2) & 0xff, ...payload];
const ascii = (s: string) => Array.from(s, (c) => c.charCodeAt(0));

describe('JPEG metadata stripping', () => {
  const app0 = seg(0xe0, [...ascii('JFIF'), 0, 1, 1]);
  const exif = seg(0xe1, [...ascii('Exif'), 0, 0, ...ascii('GPS 51.5N 0.12W')]);
  const iptc = seg(0xed, ascii('Photoshop 3.0 Place: Home'));
  const comment = seg(0xfe, ascii('taken at my house'));
  const dqt = seg(0xdb, [0, ...new Array(64).fill(1)]);
  const sos = [0xff, 0xda, 0, 8, 1, 1, 0, 0, 63, 0, 0x12, 0x34, 0x56, 0xff, 0xd9];
  const jpeg = Uint8Array.from([0xff, 0xd8, ...app0, ...exif, ...iptc, ...comment, ...dqt, ...sos]);

  it('removes EXIF/GPS, IPTC and comments but keeps image segments and data', () => {
    expect(jpegHasMetadata(jpeg)).toBe(true);
    const out = stripJpegMetadata(jpeg);
    expect(jpegHasMetadata(out)).toBe(false);
    const text = String.fromCharCode(...out);
    expect(text).not.toContain('GPS');
    expect(text).not.toContain('Place');
    expect(text).not.toContain('house');
    expect(text).toContain('JFIF');
    expect(Array.from(out.slice(-sos.length))).toEqual(sos);
    expect(out.length).toBe(jpeg.length - exif.length - iptc.length - comment.length);
  });

  it('rejects non-JPEG and truncated input', () => {
    expect(() => stripJpegMetadata(Uint8Array.from([0x89, 0x50, 0x4e, 0x47]))).toThrow();
    expect(() => stripJpegMetadata(Uint8Array.from([0xff, 0xd8, 0xff, 0xe1, 0xff, 0xff]))).toThrow();
  });
});

describe('MP4 metadata neutralizing', () => {
  const box = (type: string, body: number[]) => {
    const size = body.length + 8;
    return [(size >>> 24) & 0xff, (size >>> 16) & 0xff, (size >>> 8) & 0xff, size & 0xff, ...ascii(type), ...body];
  };
  const memIO = (bytes: Uint8Array): BoxIO => ({
    size: () => bytes.length,
    read: (o, l) => bytes.slice(o, o + l),
    write: (o, b) => bytes.set(b, o),
  });

  it('renames udta/meta in moov and tracks to free without changing sizes or offsets', () => {
    const file = Uint8Array.from([
      ...box('ftyp', ascii('isom')),
      ...box('moov', [
        ...box('mvhd', new Array(20).fill(0)),
        ...box('udta', box('©xyz', ascii('+51.5074-000.1278/'))),
        ...box('meta', ascii('com.apple.quicktime.location.ISO6709')),
        ...box('trak', [...box('tkhd', new Array(12).fill(0)), ...box('udta', ascii('device: Phone X'))]),
      ]),
      ...box('mdat', new Array(32).fill(7)),
    ]);
    const before = file.length;
    const n = neutralizeMp4Metadata(memIO(file));
    expect(n).toBe(3);
    expect(file.length).toBe(before);
    const text = String.fromCharCode(...file);
    expect(text).not.toContain('udta');
    expect(text).not.toMatch(/meta(?!data)/);
    expect(text.split('free').length - 1).toBe(3);
    expect(text).toContain('mdat');
    // The payload is wiped too: a 'free' box still holds bytes, and friends who decrypt the video could read them.
    expect(text).not.toContain('51.5074');
    expect(text).not.toContain('location');
    expect(text).not.toContain('Phone X');
  });

  it('rejects malformed box sizes', () => {
    const bad = Uint8Array.from([0, 0, 0, 200, ...ascii('moov'), 0, 0, 0, 0]);
    expect(() => neutralizeMp4Metadata(memIO(bad))).toThrow();
  });

  it('wipes top-level uuid boxes (XMP from cameras and Adobe can hold GPS) the same way', () => {
    const xmpUuid = [0xbe, 0x7a, 0xcf, 0xcb, 0x97, 0xa9, 0x42, 0xe8, 0x9c, 0x71, 0x99, 0x94, 0x91, 0xe3, 0xaf, 0xac];
    const ftyp = box('ftyp', ascii('isom'));
    const uuid = box('uuid', [...xmpUuid, ...ascii('<exif:GPSLatitude>51,30.44N</exif:GPSLatitude>')]);
    const moov = box('moov', box('mvhd', new Array(20).fill(0)));
    const mdat = box('mdat', new Array(16).fill(7));
    const file = Uint8Array.from([...ftyp, ...uuid, ...moov, ...mdat]);
    const io = memoryBoxIO(file);
    expect(mp4HasMetadata(io)).toBe(true);
    expect(neutralizeMp4Metadata(io)).toBe(1);
    expect(mp4HasMetadata(io)).toBe(false);
    expect(file.length).toBe(ftyp.length + uuid.length + moov.length + mdat.length);
    const text = String.fromCharCode(...file);
    expect(text).not.toContain('GPS');
    expect(text).not.toContain('uuid');
    // The box is now a zero-filled 'free' of the same size, and everything after it is where it was.
    expect(Array.from(file.subarray(ftyp.length, ftyp.length + uuid.length))).toEqual([...uuid.slice(0, 4), ...ascii('free'), ...new Array(uuid.length - 8).fill(0)]);
    expect(Array.from(file.subarray(ftyp.length + uuid.length))).toEqual([...moov, ...mdat]);
  });

  it('leaves uuid boxes inside tracks alone (only the top level is vendor metadata)', () => {
    const inner = box('uuid', new Array(16).fill(1));
    const file = Uint8Array.from([...box('ftyp', ascii('isom')), ...box('moov', box('trak', inner))]);
    expect(neutralizeMp4Metadata(memoryBoxIO(file))).toBe(0);
    expect(String.fromCharCode(...file)).toContain('uuid');
  });
});

describe('WebM metadata voiding', () => {
  // An EBML element: its ID bytes, then its size as a vint of `sizeLen` bytes (8 = how live recorders write it).
  const el = (id: number[], body: number[], sizeLen = 1) => {
    const size: number[] = [];
    let v = body.length;
    for (let i = 0; i < sizeLen; i++) {
      size.unshift(v & 0xff);
      v = Math.floor(v / 256);
    }
    size[0] |= 0x80 >> (sizeLen - 1);
    return [...id, ...size, ...body];
  };
  const UNKNOWN = [0x01, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff];
  const EBML = [0x1a, 0x45, 0xdf, 0xa3];
  const SEGMENT = [0x18, 0x53, 0x80, 0x67];
  const SEEK_HEAD = [0x11, 0x4d, 0x9b, 0x74];
  const INFO = [0x15, 0x49, 0xa9, 0x66];
  const TRACKS = [0x16, 0x54, 0xae, 0x6b];
  const CLUSTER = [0x1f, 0x43, 0xb6, 0x75];
  const TAGS = [0x12, 0x54, 0xc3, 0x67];
  const seek = (target: number[]) => el([0x4d, 0xbb], [...el([0x53, 0xab], target), ...el([0x53, 0xac], [0x10])]);
  const header = el(EBML, el([0x42, 0x82], ascii('webm')));
  const info = el(INFO, [...el([0xbf], [1, 2, 3, 4]), ...el([0x2a, 0xd7, 0xb1], [0x0f, 0x42, 0x40]), ...el([0x7b, 0xa9], ascii('At my house'))]);
  const tracks = el(TRACKS, el([0xae], el([0xd7], [1])));
  const cluster = el(CLUSTER, [...el([0xe7], [0]), ...el([0xa3], [0x81, 0, 0, 0x80, 9, 9, 9])]);
  // A tag big enough that its Void needs a two-byte size.
  const tags = el(TAGS, el([0x73, 0x73], el([0x67, 0xc8], [...el([0x45, 0xa3], ascii('RECORDING_LOCATION')), ...el([0x44, 0x87], ascii('+51.5074-000.1278/'.repeat(6)))]), 2), 2);
  const seekHead = el(SEEK_HEAD, [...seek(INFO), ...seek(TAGS)]);

  /** Reads one element at `o` (1-byte IDs only for Void) and returns its ID's first byte and where it ends. */
  const voidAt = (b: Uint8Array, o: number) => {
    const first = b[o + 1];
    let len = 1;
    while (!(first & (0x80 >> (len - 1)))) len++;
    let size = first & ((0x80 >> (len - 1)) - 1);
    for (let i = 1; i < len; i++) size = size * 256 + b[o + 1 + i];
    return { id: b[o], end: o + 1 + len + size };
  };

  it('voids Tags, the title and what pointed at them, keeping the size and every offset', () => {
    const file = Uint8Array.from([...header, ...el(SEGMENT, [...seekHead, ...info, ...tracks, ...cluster, ...tags], 8)]);
    const before = Uint8Array.from(file);
    expect(webmHasMetadata(file)).toBe(true);
    expect(neutralizeWebmMetadata(file)).toBe(3); // Tags, Title, the Seek entry for Tags
    expect(webmHasMetadata(file)).toBe(false);
    expect(file.length).toBe(before.length);
    const text = String.fromCharCode(...file);
    expect(text).not.toContain('51.5074');
    expect(text).not.toContain('RECORDING_LOCATION');
    expect(text).not.toContain('my house');
    // Tags is one Void of exactly its old length; the tracks and frames before it are untouched.
    const tagsAt = file.length - tags.length;
    expect(voidAt(file, tagsAt)).toEqual({ id: 0xec, end: file.length });
    const clusterAt = tagsAt - cluster.length;
    expect(Array.from(file.subarray(clusterAt - tracks.length, tagsAt))).toEqual([...tracks, ...cluster]);
    // Info keeps its timecode scale; its title and now-wrong CRC-32 are Voids.
    const infoAt = header.length + 12 + seekHead.length;
    expect(Array.from(file.subarray(infoAt, infoAt + 4))).toEqual(INFO);
    expect(text).toContain(String.fromCharCode(0x2a, 0xd7, 0xb1, 0x83, 0x0f, 0x42, 0x40));
    expect(text).not.toContain(String.fromCharCode(0xbf, 0x84, 1, 2, 3, 4));
    // The SeekHead still points at Info.
    expect(text).toContain(String.fromCharCode(0x53, 0xab, 0x84, ...INFO));
    expect(text).not.toContain(String.fromCharCode(0x53, 0xab, 0x84, ...TAGS));
  });

  it('reads through a live recording (Segment and Clusters without sizes) to Tags at the end', () => {
    const open = [...CLUSTER, ...UNKNOWN, ...el([0xe7], [0]), ...el([0xa3], [0x81, 0, 0, 0x80, 5])];
    const file = Uint8Array.from([...header, ...SEGMENT, ...UNKNOWN, ...info, ...tracks, ...open, ...open, ...tags]);
    expect(neutralizeWebmMetadata(file)).toBe(2);
    expect(webmHasMetadata(file)).toBe(false);
    expect(String.fromCharCode(...file)).not.toContain('51.5074');
    expect(voidAt(file, file.length - tags.length)).toEqual({ id: 0xec, end: file.length });
  });

  it('leaves a WebM without metadata exactly as it was', () => {
    const file = Uint8Array.from([...header, ...el(SEGMENT, [...el(SEEK_HEAD, seek(INFO)), ...el(INFO, el([0x2a, 0xd7, 0xb1], [1])), ...tracks, ...cluster], 8)]);
    const before = Array.from(file);
    expect(webmHasMetadata(file)).toBe(false);
    expect(neutralizeWebmMetadata(file)).toBe(0);
    expect(Array.from(file)).toEqual(before);
  });

  it('refuses what it can’t read through', () => {
    expect(() => neutralizeWebmMetadata(Uint8Array.from(ascii('not a video')))).toThrow();
    const truncated = Uint8Array.from([...header, ...el(SEGMENT, [...info, ...tags], 8)]).slice(0, -10);
    expect(() => neutralizeWebmMetadata(truncated)).toThrow();
  });
});

describe('GIF metadata stripping', () => {
  // A 1×1 animated GIF: header, screen, a 2-colour table, then the blocks a GIF can carry.
  const head = [...ascii('GIF89a'), 1, 0, 1, 0, 0x80, 0, 0, 0, 0, 0, 255, 255, 255];
  const comment = [0x21, 0xfe, 9, ...ascii('my street'), 0];
  const loop = [0x21, 0xff, 11, ...ascii('NETSCAPE2.0'), 3, 1, 0, 0, 0];
  const xmp = [0x21, 0xff, 11, ...ascii('XMP DataXMP'), 6, ...ascii('<x:gps'), 0];
  const timing = [0x21, 0xf9, 4, 0, 10, 0, 0, 0];
  const frame = [0x2c, 0, 0, 0, 0, 1, 0, 1, 0, 0, 2, 2, 0x4c, 0x01, 0];
  const gif = Uint8Array.from([...head, comment, loop, xmp, timing, frame, comment].flat().concat([0x3b]));

  it('keeps the frames, their timing and the loop, and drops comments and embedded data like XMP', () => {
    expect(isGif(gif)).toBe(true);
    expect(gifHasMetadata(gif)).toBe(true);
    const clean = stripGifMetadata(gif);
    expect(Array.from(clean)).toEqual([...head, ...loop, ...timing, ...frame, 0x3b]);
    expect(gifHasMetadata(clean)).toBe(false);
  });

  it('refuses what isn’t a whole GIF', () => {
    expect(isGif(Uint8Array.from([0xff, 0xd8, 0xff]))).toBe(false);
    expect(() => stripGifMetadata(Uint8Array.from(ascii('GIF89a')))).toThrow();
    expect(() => stripGifMetadata(gif.slice(0, gif.length - 6))).toThrow();
  });
});
