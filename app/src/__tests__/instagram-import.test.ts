import { caption, fixMetaText } from '@/lib/import-download';
import { readInstagram } from '@/lib/instagram-import';
import type { Archive } from '@/lib/zip-reader';

// Made-up downloads in the shape Instagram writes (never a real one: the repo is public).
function archive(files: Record<string, string | number>): Archive {
  return {
    paths: Object.keys(files),
    size: (p) => (typeof files[p] === 'number' ? (files[p] as number) : String(files[p]).length),
    blob: async (p) => new Blob([String(files[p])]),
    text: async (p) => String(files[p]),
  };
}

const t = (iso: string) => Date.parse(iso) / 1000;

const POSTS = JSON.stringify([
  // A single photo: caption and time on its media. Meta's escaped UTF-8 ("é", "🌅") and a location to ignore.
  {
    media: [
      {
        uri: 'media/posts/201905/sunset.jpg',
        creation_timestamp: t('2019-05-01T18:30:00Z'),
        title: 'CafÃ© by the sea ð\u009f\u008c\u0085',
        media_metadata: { photo_metadata: { exif_data: [{ latitude: 26.2, longitude: 50.6 }] } },
      },
    ],
  },
  // A carousel: caption and time on the post, photos and a video together.
  {
    title: 'Trip',
    creation_timestamp: t('2022-07-01T09:00:00Z'),
    media: [
      { uri: 'media/posts/202207/1.jpg', creation_timestamp: t('2022-07-01T09:00:00Z'), title: '' },
      { uri: 'media/posts/202207/2.mp4', creation_timestamp: t('2022-07-01T09:00:00Z'), title: '' },
      { uri: 'media/posts/202207/3.heic', creation_timestamp: t('2022-07-01T09:00:00Z'), title: '' },
    ],
  },
]);

const FILES = {
  'instagram-me-2026-12-04/your_instagram_activity/media/posts_1.json': POSTS,
  'instagram-me-2026-12-04/your_instagram_activity/media/reels.json': JSON.stringify({
    ig_reels_media: [{ media: [{ uri: 'media/reels/202301/r.mp4', creation_timestamp: t('2023-01-02T10:00:00Z'), title: 'Dance' }] }],
  }),
  'instagram-me-2026-12-04/your_instagram_activity/media/stories.json': JSON.stringify({
    ig_stories: [{ uri: 'media/stories/202401/s.jpg', creation_timestamp: t('2024-01-05T08:00:00Z'), title: '' }],
  }),
  'instagram-me-2026-12-04/connections/followers_and_following/close_friends.json': JSON.stringify({
    relationships_close_friends: [
      { title: '', string_list_data: [{ href: 'https://www.instagram.com/ana.k', value: 'ana.k', timestamp: 1 }] },
      { title: 'bilal', string_list_data: [{ href: 'https://www.instagram.com/_u/bilal', timestamp: 1 }] },
    ],
  }),
  'instagram-me-2026-12-04/media/posts/201905/sunset.jpg': 'jpeg',
  'instagram-me-2026-12-04/media/posts/202207/1.jpg': 'jpeg',
  'instagram-me-2026-12-04/media/posts/202207/2.mp4': 'mp4',
  'instagram-me-2026-12-04/media/posts/202207/3.heic': 'heic',
  'instagram-me-2026-12-04/media/reels/202301/r.mp4': 'mp4',
  'instagram-me-2026-12-04/media/stories/202401/s.jpg': 'jpeg',
  // Other people's things in the same download, never read.
  'instagram-me-2026-12-04/your_instagram_activity/comments/post_comments_1.json': '[{"string_map_data":{"Comment":{"value":"someone else"}}}]',
  'instagram-me-2026-12-04/your_instagram_activity/likes/liked_posts.json': '{}',
};

describe('reading my Instagram download', () => {
  it('finds my posts, reels and stories with their captions and dates, newest first', async () => {
    const d = await readInstagram(archive(FILES));
    expect(d.found).toBe(true);
    expect(d.items.map((i) => [i.kind, new Date(i.at).toISOString(), i.text])).toEqual([
      ['story', '2024-01-05T08:00:00.000Z', ''],
      ['reel', '2023-01-02T10:00:00.000Z', 'Dance'],
      ['post', '2022-07-01T09:00:00.000Z', 'Trip'],
      ['post', '2019-05-01T18:30:00.000Z', 'Café by the sea 🌅'],
    ]);
    // Carousel: a photo and a video together, in order, found under the download's top folder; HEIC left out.
    expect(d.items[2].media).toEqual([
      { path: 'instagram-me-2026-12-04/media/posts/202207/1.jpg', type: 'image', bytes: 4 },
      { path: 'instagram-me-2026-12-04/media/posts/202207/2.mp4', type: 'video', bytes: 3 },
    ]);
    expect(d.skipped).toEqual({ unsupported: 1 });
    // Stable ids, so a second run recognises what's already in.
    expect(d.items[3].id).toBe('post:media/posts/201905/sunset.jpg');
  });

  it('never keeps locations or other people’s things', async () => {
    const d = await readInstagram(archive(FILES));
    expect(JSON.stringify(d)).not.toMatch(/latitude|26\.2|someone else/);
  });

  it('lists my Close Friends to invite', async () => {
    expect((await readInstagram(archive(FILES))).friends).toEqual(['ana.k', 'bilal']);
  });

  it('a file missing from the parts I picked, and one too big, are counted, not imported', async () => {
    const files: Record<string, string | number> = { ...FILES, 'instagram-me-2026-12-04/media/reels/202301/r.mp4': 600 * 1024 * 1024 };
    delete files['instagram-me-2026-12-04/media/stories/202401/s.jpg'];
    const d = await readInstagram(archive(files));
    expect(d.items.map((i) => i.kind)).toEqual(['post', 'post']);
    expect(d.skipped).toEqual({ unsupported: 1, missing: 1, tooBig: 1 });
  });

  it('reads downloads from before 2020 (media.json)', async () => {
    const d = await readInstagram(
      archive({
        'me_20190101/media.json': JSON.stringify({
          photos: [{ caption: 'Old one', taken_at: '2016-03-04T05:06:07+00:00', path: 'photos/201603/a.jpg' }],
          videos: [{ caption: '', taken_at: '2017-01-01T00:00:00+00:00', path: 'videos/201701/b.mp4' }],
        }),
        'me_20190101/photos/201603/a.jpg': 'jpeg',
        'me_20190101/videos/201701/b.mp4': 'mp4',
      }),
    );
    expect(d.items.map((i) => [i.kind, i.text, i.media[0].type])).toEqual([
      ['post', '', 'video'],
      ['post', 'Old one', 'image'],
    ]);
  });

  it('says when the files aren’t an Instagram download in JSON (the HTML one, or something else)', async () => {
    const d = await readInstagram(archive({ 'instagram-me/your_instagram_activity/media/posts_1.html': '<html></html>' }));
    expect(d).toMatchObject({ found: false, items: [] });
  });
});

describe('captions', () => {
  it('undoes Meta’s escaping only where it is escaping', () => {
    expect(fixMetaText('CafÃ©')).toBe('Café');
    expect(fixMetaText('Café')).toBe('Café'); // already right (one character, not two bytes)
    expect(fixMetaText('Plain')).toBe('Plain');
    expect(fixMetaText('مرحبا')).toBe('مرحبا');
  });

  it('keeps up to 5,000 characters', () => {
    expect([...caption('a'.repeat(6000))]).toHaveLength(5000);
    expect(caption('a'.repeat(6000)).endsWith('…')).toBe(true);
    expect(caption('  spaced  ')).toBe('spaced');
    expect(caption(undefined)).toBe('');
  });
});
