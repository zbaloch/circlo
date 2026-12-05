import type { Audience } from '@/lib/addressbook';
import { runImport, type RunDeps } from '@/lib/import-run';
import type { ImportItem } from '@/lib/import-download';
import type { NewAttachment, PreparedItem } from '@/lib/media';

const item = (id: string, iso: string, paths: string[], text = id): ImportItem => ({
  id,
  kind: 'post',
  at: Date.parse(iso),
  text,
  media: paths.map((path) => ({ path, type: path.endsWith('.mp4') ? 'video' : 'image', bytes: 10 })),
});

const ITEMS = [item('p2', '2022-07-01T09:00:00Z', ['a.jpg', 'b.mp4']), item('p1', '2019-05-01T18:30:00Z', ['c.jpg'])];
const FAMILY: Audience = { kind: 'circles', ids: [1] };

function deps(over: Partial<RunDeps> = {}) {
  const sent: Parameters<RunDeps['create']>[0][] = [];
  const remembered: string[] = [];
  const d: RunDeps = {
    read: async (path) => new Blob([path]),
    prepare: async (_file, type, path) => ({ type, full: { path }, preview: {}, durationMs: 0 }) as unknown as PreparedItem,
    upload: async (items) => items.map((i, n) => ({ type: i.type, objectKey: `k${n}`, previewKey: `p${n}`, width: 1, height: 1, durationMs: 0 }) as NewAttachment),
    create: async (body) => {
      sent.push(body);
      return true;
    },
    sha256: async (text) => `hash(${text})`,
    done: new Set(),
    remember: async (key) => void remembered.push(key),
    sleep: async () => undefined,
    ...over,
  };
  return { d, sent, remembered };
}

describe('running an import', () => {
  it('sends each chosen post with its original date, its audience and a key made from the source and item', async () => {
    const { d, sent, remembered } = deps();
    const progress: number[] = [];
    const r = await runImport('instagram', ITEMS, (i) => (i.id === 'p1' ? FAMILY : { kind: 'onlyMe' }), d, (p) => progress.push(p.finished));
    expect(r).toMatchObject({ imported: 2, already: 0, failed: 0, full: false, total: 2 });
    expect(sent).toEqual([
      { text: 'p2', audience: { kind: 'onlyMe' }, at: '2022-07-01T09:00:00.000Z', key: 'hash(instagram:p2)', media: [expect.objectContaining({ type: 'image' }), expect.objectContaining({ type: 'video' })] },
      { text: 'p1', audience: FAMILY, at: '2019-05-01T18:30:00.000Z', key: 'hash(instagram:p1)', media: [expect.objectContaining({ type: 'image' })] },
    ]);
    expect(remembered).toEqual(['hash(instagram:p2)', 'hash(instagram:p1)']);
    expect(progress).toEqual([1, 2]);
  });

  it('skips what this device already imported, and counts what the server already had', async () => {
    const { d, sent } = deps({ done: new Set(['hash(instagram:p2)']), create: async () => false });
    const r = await runImport('instagram', ITEMS, () => ({ kind: 'onlyMe' }), d);
    expect(r).toMatchObject({ imported: 0, already: 2 });
    expect(sent).toEqual([]);
  });

  it('stops when the free storage is full', async () => {
    const { d } = deps({
      upload: async () => {
        throw Object.assign(new Error('storage_full'), { code: 'storage_full', status: 413 });
      },
    });
    expect(await runImport('instagram', ITEMS, () => ({ kind: 'onlyMe' }), d)).toMatchObject({ full: true, imported: 0, finished: 0 });
  });

  it('waits out a rate limit, retries a dropped connection, and gives up on a post the server refuses', async () => {
    let calls = 0;
    const waited: number[] = [];
    const { d, sent } = deps({
      sleep: async (ms) => void waited.push(ms),
      create: async (body) => {
        calls++;
        if (calls === 1) throw Object.assign(new Error('rate_limited'), { code: 'rate_limited', status: 429, retryAfter: 5 });
        if (calls === 2) throw new TypeError('Failed to fetch');
        if (body.text === 'p1') throw Object.assign(new Error('invalid_date'), { code: 'invalid_date', status: 400 });
        sent.push(body);
        return true;
      },
    });
    const r = await runImport('instagram', ITEMS, () => ({ kind: 'onlyMe' }), d);
    expect(r).toMatchObject({ imported: 1, failed: 1 });
    expect(waited).toEqual([6000, 2000]);
  });

  // Snapchat keeps a photo's caption, stickers and drawings as a separate picture: drawn on before the photo is prepared.
  it('draws a photo’s overlay on before preparing it, and keeps the photo if that fails', async () => {
    const drawn: string[] = [];
    const prepared: string[] = [];
    const names = new Map<Blob, string>();
    const named = (name: string) => {
      const b = new Blob([name]);
      names.set(b, name);
      return b;
    };
    const { d, sent } = deps({
      read: async (path) => named(path),
      overlay: async (photo, overlay) => {
        const both = `${names.get(photo)}+${names.get(overlay)}`;
        drawn.push(both);
        if (both.startsWith('bad')) throw new Error('can’t draw');
        return named(both);
      },
      prepare: async (file, type) => {
        prepared.push(names.get(file)!);
        return { type, full: {}, preview: {}, durationMs: 0 } as unknown as PreparedItem;
      },
    });
    const snap = (id: string, path: string, overlay: string): ImportItem => ({ id, kind: 'memory', at: Date.parse('2024-05-01T00:00:00Z'), text: '', media: [{ path, type: 'image', bytes: 1, overlay }] });
    const r = await runImport('snapchat', [snap('m1', 'a.jpg', 'a.png'), snap('m2', 'bad.jpg', 'bad.png')], () => ({ kind: 'onlyMe' }), d);
    expect(drawn).toEqual(['a.jpg+a.png', 'bad.jpg+bad.png']);
    expect(prepared).toEqual(['a.jpg+a.png', 'bad.jpg']);
    expect(r).toMatchObject({ imported: 2, leftOut: 0 });
    expect(sent).toHaveLength(2);
  });

  it('a photo that can’t be prepared is left out; the rest of the post still comes', async () => {
    const { d, sent } = deps({
      prepare: async (_f, type, path) => {
        if (path === 'b.mp4') throw new Error('Couldn’t remove this video’s hidden details');
        return { type, full: {}, preview: {}, durationMs: 0 } as unknown as PreparedItem;
      },
    });
    const r = await runImport('instagram', ITEMS, () => ({ kind: 'onlyMe' }), d);
    expect(r).toMatchObject({ imported: 2, leftOut: 1 });
    expect(sent[0].media).toHaveLength(1);
  });

  it('can be stopped, and started again later from where it was', async () => {
    const { d, sent } = deps();
    let stop = false;
    const r = await runImport('instagram', ITEMS, () => ({ kind: 'onlyMe' }), d, () => (stop = true), () => stop);
    expect(r).toMatchObject({ stopped: true, imported: 1 });
    const again = await runImport('instagram', ITEMS, () => ({ kind: 'onlyMe' }), d);
    expect(again).toMatchObject({ imported: 1, already: 1 });
    expect(sent.map((s) => s.text)).toEqual(['p2', 'p1']);
  });
});
