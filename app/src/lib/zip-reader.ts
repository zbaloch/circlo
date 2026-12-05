/**
 * Reads zip files the person picked (an Instagram download, v1.4 importers) without loading them whole: a download can
 * be several GB in several zip files. Only the central directory is read up front; each entry is sliced out of the
 * file when it's needed, and inflated with the browser's own DecompressionStream. Zip64 is understood (archives and
 * entries over 4 GB). Encrypted entries and other compression methods are refused. Nothing here is uploaded.
 */

export type ZipEntry = {
  /** Path inside the zip, with forward slashes. */
  path: string;
  size: number;
  compressedSize: number;
  method: number;
  offset: number;
  encrypted: boolean;
  /** Which picked file it's in. */
  file: Blob;
};

/** Inflates raw DEFLATE data (method 8). Injectable for tests; the default uses DecompressionStream. */
export type Inflate = (data: Blob) => Promise<Blob>;

const browserInflate: Inflate = async (data) => {
  const stream = data.stream().pipeThrough(new DecompressionStream('deflate-raw'));
  return new Response(stream).blob();
};

const EOCD = 0x06054b50;
const ZIP64_LOCATOR = 0x07064b50;
const ZIP64_EOCD = 0x06064b50;
const CENTRAL = 0x02014b50;
const LOCAL = 0x04034b50;
const MAX_COMMENT = 0xffff;

async function bytes(file: Blob, start: number, end: number): Promise<DataView> {
  return new DataView(await file.slice(start, end).arrayBuffer());
}

/** A little-endian 64-bit number (safe up to 2^53, far more than any download). */
function u64(v: DataView, at: number): number {
  return v.getUint32(at, true) + v.getUint32(at + 4, true) * 2 ** 32;
}

/** The entries of one zip file (files only, not folders). Throws for something that isn't a zip. */
export async function listZip(file: Blob): Promise<ZipEntry[]> {
  const tailStart = Math.max(0, file.size - (22 + MAX_COMMENT));
  const tail = await bytes(file, tailStart, file.size);
  let eocd = -1;
  for (let i = tail.byteLength - 22; i >= 0; i--) {
    if (tail.getUint32(i, true) === EOCD) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new Error('not a zip');
  let count = tail.getUint16(eocd + 10, true);
  let cdSize = tail.getUint32(eocd + 12, true);
  let cdOffset = tail.getUint32(eocd + 16, true);
  if (count === 0xffff || cdSize === 0xffffffff || cdOffset === 0xffffffff) {
    const loc = eocd - 20;
    if (loc < 0 || tail.getUint32(loc, true) !== ZIP64_LOCATOR) throw new Error('not a zip');
    const at = u64(tail, loc + 8);
    const z = await bytes(file, at, at + 56);
    if (z.getUint32(0, true) !== ZIP64_EOCD) throw new Error('not a zip');
    count = u64(z, 32);
    cdSize = u64(z, 40);
    cdOffset = u64(z, 48);
  }
  const cd = await bytes(file, cdOffset, cdOffset + cdSize);
  const names = new TextDecoder();
  const out: ZipEntry[] = [];
  let p = 0;
  for (let n = 0; n < count; n++) {
    if (cd.getUint32(p, true) !== CENTRAL) throw new Error('not a zip');
    const flags = cd.getUint16(p + 8, true);
    const method = cd.getUint16(p + 10, true);
    let compressedSize = cd.getUint32(p + 20, true);
    let size = cd.getUint32(p + 24, true);
    const nameLength = cd.getUint16(p + 28, true);
    const extraLength = cd.getUint16(p + 30, true);
    const commentLength = cd.getUint16(p + 32, true);
    let offset = cd.getUint32(p + 42, true);
    const path = names.decode(new Uint8Array(cd.buffer, cd.byteOffset + p + 46, nameLength)).replace(/\\/g, '/');
    // Zip64: the sizes and offset that didn't fit are in the 0x0001 extra field, in this order.
    let e = p + 46 + nameLength;
    const end = e + extraLength;
    while (e + 4 <= end) {
      const id = cd.getUint16(e, true);
      const len = cd.getUint16(e + 2, true);
      if (id === 0x0001) {
        let q = e + 4;
        if (size === 0xffffffff) {
          size = u64(cd, q);
          q += 8;
        }
        if (compressedSize === 0xffffffff) {
          compressedSize = u64(cd, q);
          q += 8;
        }
        if (offset === 0xffffffff) offset = u64(cd, q);
      }
      e += 4 + len;
    }
    if (!path.endsWith('/')) out.push({ path, size, compressedSize, method, offset, encrypted: (flags & 1) === 1, file });
    p = end + commentLength;
  }
  return out;
}

/** One entry's contents. */
export async function readEntry(entry: ZipEntry, inflate: Inflate = browserInflate): Promise<Blob> {
  if (entry.encrypted) throw new Error('encrypted');
  const head = await bytes(entry.file, entry.offset, entry.offset + 30);
  if (head.getUint32(0, true) !== LOCAL) throw new Error('not a zip');
  const start = entry.offset + 30 + head.getUint16(26, true) + head.getUint16(28, true);
  const data = entry.file.slice(start, start + entry.compressedSize);
  if (entry.method === 0) return data;
  if (entry.method === 8) return inflate(data);
  throw new Error('unsupported compression');
}

/** Several picked zip files read as one: a big download comes in parts, each a whole zip. */
export type Archive = {
  paths: string[];
  size(path: string): number;
  blob(path: string): Promise<Blob>;
  text(path: string): Promise<string>;
};

export async function openArchive(files: Blob[], inflate: Inflate = browserInflate): Promise<Archive> {
  const entries = new Map<string, ZipEntry>();
  for (const f of files) for (const e of await listZip(f)) if (!entries.has(e.path)) entries.set(e.path, e);
  const get = (path: string) => {
    const e = entries.get(path);
    if (!e) throw new Error(`missing ${path}`);
    return e;
  };
  return {
    paths: [...entries.keys()],
    size: (path) => entries.get(path)?.size ?? 0,
    blob: async (path) => readEntry(get(path), inflate),
    text: async (path) => (await readEntry(get(path), inflate)).text(),
  };
}
