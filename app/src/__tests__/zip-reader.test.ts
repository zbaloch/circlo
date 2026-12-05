import { listZip, openArchive, readEntry } from '@/lib/zip-reader';

// Jest runs in Node; zlib makes real DEFLATE data, so the reader is checked against what zip tools write.
declare function require(name: string): unknown;
const zlib = require('zlib') as { deflateRawSync(b: Uint8Array): Uint8Array };

type File = { path: string; data: string; deflate?: boolean };

/** Writes a zip: local headers and data, then the central directory, then its end; `zip64` uses the Zip64 forms. */
export function makeZip(files: File[], { zip64 = false, prefix = 0 } = {}): Blob {
  const enc = new TextEncoder();
  const parts: Uint8Array[] = [new Uint8Array(prefix)];
  const central: Uint8Array[] = [];
  let offset = prefix;
  for (const f of files) {
    const name = enc.encode(f.path);
    const raw = enc.encode(f.data);
    const data = f.deflate ? zlib.deflateRawSync(raw) : raw;
    const local = new DataView(new ArrayBuffer(30));
    local.setUint32(0, 0x04034b50, true);
    local.setUint16(8, f.deflate ? 8 : 0, true);
    local.setUint32(18, data.length, true);
    local.setUint32(22, raw.length, true);
    local.setUint16(26, name.length, true);
    parts.push(new Uint8Array(local.buffer), name, data);
    const extra = zip64 ? new DataView(new ArrayBuffer(28)) : null;
    if (extra) {
      extra.setUint16(0, 0x0001, true);
      extra.setUint16(2, 24, true);
      extra.setUint32(4, raw.length, true);
      extra.setUint32(12, data.length, true);
      extra.setUint32(20, offset, true);
    }
    const c = new DataView(new ArrayBuffer(46));
    c.setUint32(0, 0x02014b50, true);
    c.setUint16(8, 0x0800, true);
    c.setUint16(10, f.deflate ? 8 : 0, true);
    c.setUint32(20, zip64 ? 0xffffffff : data.length, true);
    c.setUint32(24, zip64 ? 0xffffffff : raw.length, true);
    c.setUint16(28, name.length, true);
    c.setUint16(30, extra ? 28 : 0, true);
    c.setUint32(42, zip64 ? 0xffffffff : offset, true);
    central.push(new Uint8Array(c.buffer), name, ...(extra ? [new Uint8Array(extra.buffer)] : []));
    offset += 30 + name.length + data.length;
  }
  const cdSize = central.reduce((n, p) => n + p.length, 0);
  const tail: Uint8Array[] = [];
  if (zip64) {
    const z = new DataView(new ArrayBuffer(56));
    z.setUint32(0, 0x06064b50, true);
    z.setUint32(32, files.length, true);
    z.setUint32(40, cdSize, true);
    z.setUint32(48, offset, true);
    const loc = new DataView(new ArrayBuffer(20));
    loc.setUint32(0, 0x07064b50, true);
    loc.setUint32(8, offset + cdSize, true);
    tail.push(new Uint8Array(z.buffer), new Uint8Array(loc.buffer));
  }
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(10, zip64 ? 0xffff : files.length, true);
  end.setUint32(12, zip64 ? 0xffffffff : cdSize, true);
  end.setUint32(16, zip64 ? 0xffffffff : offset, true);
  return new Blob([...parts, ...central, ...tail, new Uint8Array(end.buffer)] as BlobPart[]);
}

describe('reading a picked zip without loading it whole', () => {
  it('lists files (not folders) and reads stored and deflated ones', async () => {
    const zip = makeZip([
      { path: 'media/', data: '' },
      { path: 'your_instagram_activity/media/posts_1.json', data: '[{"title":"Hi"}]', deflate: true },
      { path: 'media/posts/201905/a.jpg', data: 'jpeg bytes' },
    ]);
    const entries = await listZip(zip);
    expect(entries.map((e) => e.path)).toEqual(['your_instagram_activity/media/posts_1.json', 'media/posts/201905/a.jpg']);
    expect(entries[0]).toMatchObject({ method: 8, size: 16 });
    expect(await (await readEntry(entries[0])).text()).toBe('[{"title":"Hi"}]');
    expect(await (await readEntry(entries[1])).text()).toBe('jpeg bytes');
  });

  it('understands Zip64 (downloads over 4 GB)', async () => {
    const zip = makeZip([{ path: 'big.mp4', data: 'pretend this is huge', deflate: true }], { zip64: true, prefix: 7 });
    const [entry] = await listZip(zip);
    expect(entry).toMatchObject({ path: 'big.mp4', size: 20, offset: 7 });
    expect(await (await readEntry(entry)).text()).toBe('pretend this is huge');
  });

  it('reads a download in several parts as one', async () => {
    const archive = await openArchive([
      makeZip([{ path: 'part1/posts_1.json', data: '[]' }]),
      makeZip([{ path: 'media/posts/x.jpg', data: 'photo' }]),
    ]);
    expect(archive.paths.sort()).toEqual(['media/posts/x.jpg', 'part1/posts_1.json']);
    expect(archive.size('media/posts/x.jpg')).toBe(5);
    expect(await archive.text('part1/posts_1.json')).toBe('[]');
    await expect(archive.blob('nope')).rejects.toThrow('missing nope');
  });

  it('refuses something that isn’t a zip', async () => {
    await expect(listZip(new Blob(['hello, not a zip at all, sorry']))).rejects.toThrow('not a zip');
  });
});
