import { readSnapchat } from '@/lib/snapchat-import';
import type { Archive } from '@/lib/zip-reader';

// Made-up downloads in the shape Snapchat writes (never a real one: the repo is public).
function archive(files: Record<string, string | number>): Archive {
  return {
    paths: Object.keys(files),
    size: (p) => (typeof files[p] === 'number' ? (files[p] as number) : String(files[p]).length),
    blob: async (p) => new Blob([String(files[p])]),
    text: async (p) => String(files[p]),
  };
}

const ROOT = 'mydata~1733400000000';
const MID = (n: number) => `1A2B3C4D-0000-4000-8000-00000000000${n}`;
const link = (n: number) => `https://app.snapchat.com/dmd/memories?uid=u&sid=s&mid=${MID(n)}&ts=1&sig=x`;

const HISTORY = JSON.stringify({
  'Saved Media': [
    { Date: '2024-05-01 18:22:10 UTC', 'Media Type': 'Image', Location: 'Latitude, Longitude: 51.5, -0.1', 'Download Link': link(1) },
    { Date: '2023-12-31 23:59:00 UTC', 'Media Type': 'Video', Location: 'Latitude, Longitude: 0.0, 0.0', 'Download Link': link(2) },
    // Listed, but its file isn't in the zips that were picked.
    { Date: '2022-02-02 08:00:00 UTC', 'Media Type': 'Image', 'Download Link': link(3) },
  ],
});

const FRIENDS = JSON.stringify({
  Friends: [
    { Username: 'ana.k', 'Display Name': 'Ana K' },
    { Username: 'bo_99', 'Display Name': '' },
  ],
  'Deleted Friends': [{ Username: 'gone', 'Display Name': 'Gone' }],
  'Blocked Users': [{ Username: 'blocked', 'Display Name': 'Blocked' }],
});

const FILES: Record<string, string | number> = {
  [`${ROOT}/json/memories_history.json`]: HISTORY,
  [`${ROOT}/json/friends.json`]: FRIENDS,
  // A photo with its caption and stickers as a separate picture, drawn on before upload.
  [`${ROOT}/memories/2024-05-01_${MID(1)}-main.jpg`]: 'jpeg',
  [`${ROOT}/memories/2024-05-01_${MID(1)}-overlay.png`]: 'png',
  // A video's overlay can't be drawn on in the browser, so the video comes without it.
  [`${ROOT}/memories/2023-12-31_${MID(2)}-main.mp4`]: 'mp4',
  [`${ROOT}/memories/2023-12-31_${MID(2)}-overlay.png`]: 'png',
  // Not in the JSON (or no JSON at all): dated by its name, at noon.
  [`${ROOT}/memories/2021-07-04_ABCDEF00-0000-4000-8000-000000000009-main.jpg`]: 'jpeg',
  // A type Circlo can't show.
  [`${ROOT}/memories/2020-01-01_ABCDEF00-0000-4000-8000-000000000010-main.heic`]: 'heic',
  // Snaps sent in chats are never imported (rule 1: messages aren't mine alone).
  [`${ROOT}/chat_media/2024-01-01_b~abc.jpg`]: 'jpeg',
};

describe('reading a Snapchat download', () => {
  it('takes the saved Memories with their times, draws photo captions on, and never chat media', async () => {
    const d = await readSnapchat(archive(FILES));
    expect(d.found).toBe(true);
    expect(d.items.map((i) => [i.kind, new Date(i.at).toISOString(), i.text, i.media.map((m) => [m.path.slice(ROOT.length + 1), m.type, m.overlay?.slice(ROOT.length + 1)])])).toEqual([
      ['memory', '2024-05-01T18:22:10.000Z', '', [[`memories/2024-05-01_${MID(1)}-main.jpg`, 'image', `memories/2024-05-01_${MID(1)}-overlay.png`]]],
      ['memory', '2023-12-31T23:59:00.000Z', '', [[`memories/2023-12-31_${MID(2)}-main.mp4`, 'video', undefined]]],
      ['memory', '2021-07-04T12:00:00.000Z', '', [['memories/2021-07-04_ABCDEF00-0000-4000-8000-000000000009-main.jpg', 'image', undefined]]],
    ]);
    expect(d.skipped).toEqual({ missing: 1, unsupported: 1 });
    // Friends to invite (by the name they show, else their username), on this device only; never deleted or blocked ones.
    expect(d.friends).toEqual(['Ana K', 'bo_99']);
  });

  it('each Memory has its own id, the same however the parts were picked', async () => {
    const a = await readSnapchat(archive(FILES));
    const b = await readSnapchat(archive(Object.fromEntries(Object.entries(FILES).reverse())));
    expect(new Set(a.items.map((i) => i.id)).size).toBe(3);
    expect(b.items.map((i) => i.id)).toEqual(a.items.map((i) => i.id));
  });

  it('reads Memories files named without "-main", and works without the JSON', async () => {
    const d = await readSnapchat(archive({ [`${ROOT}/memories/2019-06-01_abc123.jpg`]: 'jpeg', [`${ROOT}/memories/2019-06-02_def456.mp4`]: 'mp4' }));
    expect(d.found).toBe(true);
    expect(d.items.map((i) => [new Date(i.at).toISOString(), i.media[0].type])).toEqual([
      ['2019-06-02T12:00:00.000Z', 'video'],
      ['2019-06-01T12:00:00.000Z', 'image'],
    ]);
  });

  it('isn’t found when the Memories are only links (asked for without “Export your Memories”), or it’s another download', async () => {
    expect((await readSnapchat(archive({ [`${ROOT}/json/memories_history.json`]: HISTORY, [`${ROOT}/json/friends.json`]: FRIENDS }))).found).toBe(false);
    expect((await readSnapchat(archive({ 'ig/your_instagram_activity/media/posts_1.json': '[]' }))).found).toBe(false);
  });
});
