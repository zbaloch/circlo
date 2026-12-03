// The web app's videos lose their metadata before upload, as on the phones: an MP4/MOV's udta/meta/uuid boxes become
// zero-filled 'free' boxes and a WebM's Tags/title become Voids, in a copy of the picked bytes that is what's uploaded.
import { prepare, stripVideoMetadata } from '@/lib/media.web';

jest.mock('@/api/client', () => ({ api: { POST: jest.fn() }, ok: (r: { data: unknown }) => r.data }));

const ascii = (s: string) => Array.from(s, (c) => c.charCodeAt(0));
const box = (type: string, body: number[]) => {
  const size = body.length + 8;
  return [(size >>> 24) & 0xff, (size >>> 16) & 0xff, (size >>> 8) & 0xff, size & 0xff, ...ascii(type), ...body];
};
const LOCATION = '+51.5074-000.1278/';

/** A tiny MP4 or MOV whose moov/udta holds an ©xyz location atom, as phones write it. */
function video(brand: 'isom' | 'qt  ') {
  const ftyp = box('ftyp', ascii(brand));
  const moov = box('moov', [...box('mvhd', new Array(20).fill(0)), ...box('udta', box('©xyz', [0, 18, 0x15, 0xc7, ...ascii(LOCATION)]))]);
  const mdat = box('mdat', new Array(24).fill(7));
  return { bytes: Uint8Array.from([...ftyp, ...moov, ...mdat]), ftyp, moov, mdat };
}

const text = (b: Uint8Array) => String.fromCharCode(...b);

describe.each([
  ['video/mp4', 'isom'],
  ['video/quicktime', 'qt  '],
] as const)('%s', (mime, brand) => {
  it('loses its location, keeping its size and every box where it was', () => {
    const { bytes, ftyp, moov, mdat } = video(brand);
    expect(text(bytes)).toContain(LOCATION);
    stripVideoMetadata(bytes, mime);
    expect(bytes.length).toBe(ftyp.length + moov.length + mdat.length);
    expect(text(bytes)).not.toContain(LOCATION);
    expect(text(bytes)).not.toContain('©xyz');
    expect(text(bytes)).not.toContain('udta');
    expect(Array.from(bytes.subarray(0, ftyp.length))).toEqual(ftyp);
    expect(Array.from(bytes.subarray(ftyp.length, ftyp.length + 4))).toEqual(moov.slice(0, 4)); // moov's size
    expect(text(bytes.subarray(ftyp.length + 4, ftyp.length + 8))).toBe('moov');
    expect(Array.from(bytes.subarray(ftyp.length + moov.length))).toEqual(mdat);
  });
});

it('refuses a video it can’t read through, rather than upload it with its metadata', () => {
  const broken = Uint8Array.from([0, 0, 0, 200, ...ascii('moov'), ...ascii(LOCATION)]);
  expect(() => stripVideoMetadata(broken, 'video/mp4')).toThrow(/where it was filmed/);
  expect(() => stripVideoMetadata(Uint8Array.from(ascii('not a webm at all')), 'video/webm')).toThrow(/where it was filmed/);
});

describe('prepare', () => {
  const realFetch = globalThis.fetch;
  const doc = (globalThis as { document?: unknown }).document;

  beforeEach(() => {
    // A browser just big enough for the poster frame: a <video> that loads and seeks at once, and a canvas.
    (globalThis as { document?: unknown }).document = {
      createElement: (tag: string) => {
        if (tag === 'canvas') return { getContext: () => ({ drawImage: () => {} }), toBlob: (cb: (b: Blob) => void) => cb(new Blob([new Uint8Array([0xff, 0xd8, 0xff, 0xd9])])) };
        const v: Record<string, unknown> = { duration: 2, videoWidth: 640, videoHeight: 360 };
        return new Proxy(v, {
          set(t, key, value) {
            t[key as string] = value;
            if (key === 'src') setTimeout(() => (t.onloadeddata as () => void)());
            if (key === 'currentTime') setTimeout(() => (t.onseeked as () => void)());
            return true;
          },
        });
      },
    };
  });

  afterEach(() => {
    globalThis.fetch = realFetch;
    (globalThis as { document?: unknown }).document = doc;
  });

  it('uploads the cleaned bytes, with the same type, not the picked original', async () => {
    const { bytes } = video('qt  ');
    const original = Uint8Array.from(bytes);
    globalThis.fetch = jest.fn(async () => ({ blob: async () => new Blob([original], { type: 'video/quicktime' }) })) as never;
    const item = await prepare({ uri: 'blob:picked', type: 'video', width: 640, height: 360 });
    expect(item.full.mime).toBe('video/quicktime');
    expect(item.full.blob.type).toBe('video/quicktime');
    const sent = new Uint8Array(await item.full.blob.arrayBuffer());
    expect(sent.length).toBe(original.length);
    expect(text(sent)).not.toContain(LOCATION);
    expect(text(original)).toContain(LOCATION); // what was picked is left alone
    expect(item.durationMs).toBe(2000);
  });

  it('adds nothing when the metadata can’t be removed', async () => {
    const broken = Uint8Array.from([0, 0, 0, 200, ...ascii('moov'), ...ascii(LOCATION)]);
    globalThis.fetch = jest.fn(async () => ({ blob: async () => new Blob([broken], { type: 'video/mp4' }) })) as never;
    await expect(prepare({ uri: 'blob:picked', type: 'video', width: 1, height: 1 })).rejects.toThrow(/where it was filmed/);
  });
});
