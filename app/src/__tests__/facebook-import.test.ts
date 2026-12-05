import { readFacebook } from '@/lib/facebook-import';
import type { Archive } from '@/lib/zip-reader';

// Made-up downloads in the shape Facebook writes (never a real one: the repo is public).
function archive(files: Record<string, string | number>): Archive {
  return {
    paths: Object.keys(files),
    size: (p) => (typeof files[p] === 'number' ? (files[p] as number) : String(files[p]).length),
    blob: async (p) => new Blob([String(files[p])]),
    text: async (p) => String(files[p]),
  };
}

const t = (iso: string) => Date.parse(iso) / 1000;
const ROOT = 'facebook-me-2026-12-05';
const P = 'your_facebook_activity/posts';
const media = (uri: string, at: string, description?: string) => ({ media: { uri, creation_timestamp: t(at), description, media_metadata: { photo_metadata: { exif_data: [{ latitude: 1, longitude: 2 }] } } } });

const POSTS = JSON.stringify([
  // A status with Meta's escaped UTF-8, a feeling and friends tagged (left out).
  { timestamp: t('2012-03-04T10:00:00Z'), title: 'Me updated their status.', data: [{ post: 'CafÃ© day' }, { update_timestamp: t('2012-03-04T10:00:00Z') }], tags: [{ name: 'Ana' }] },
  // Two photos and a video, with the post's text.
  {
    timestamp: t('2015-06-01T12:00:00Z'),
    data: [{ post: 'Beach' }],
    attachments: [{ data: [media(`${P}/media/Beach_1/1.jpg`, '2015-06-01T12:00:00Z', 'first'), media(`${P}/media/Beach_1/2.jpg`, '2015-06-01T12:00:00Z'), media(`${P}/media/Beach_1/3.mp4`, '2015-06-01T12:00:00Z')] }],
  },
  // A link I shared, with what I wrote: the link stays in the text.
  { timestamp: t('2016-01-01T08:00:00Z'), data: [{ post: 'Worth reading' }], attachments: [{ data: [{ external_context: { url: 'https://example.org/a' } }] }] },
  // Someone else's post, shared on with a comment: left out (no reposts).
  { timestamp: t('2017-01-01T08:00:00Z'), title: 'Me shared a post.', data: [{ post: 'So true' }], attachments: [{ data: [{ external_context: { url: 'https://www.facebook.com/someone/posts/1' } }] }] },
  // A check-in with nothing of mine: left out. One photo whose text is on the photo.
  { timestamp: t('2018-01-01T08:00:00Z'), title: 'Me was at Some Place.', attachments: [{ data: [{ place: { name: 'Some Place', coordinate: { latitude: 1, longitude: 2 } } }] }] },
  { timestamp: t('2019-02-02T08:00:00Z'), attachments: [{ data: [media(`${P}/media/Mobileuploads_9/9.jpg`, '2019-02-02T08:00:00Z', 'On the photo')] }] },
]);

const FILES: Record<string, string | number> = {
  [`${ROOT}/${P}/your_posts__check_ins__photos_and_videos_1.json`]: POSTS,
  [`${ROOT}/${P}/media/Beach_1/1.jpg`]: 'j',
  [`${ROOT}/${P}/media/Beach_1/2.jpg`]: 'j',
  [`${ROOT}/${P}/media/Beach_1/3.mp4`]: 'v',
  [`${ROOT}/${P}/media/Mobileuploads_9/9.jpg`]: 'j',
  // An album I made: one photo already in a post, two more.
  [`${ROOT}/${P}/album/0.json`]: JSON.stringify({
    name: 'Summer 2015',
    photos: [
      { uri: `${P}/media/Summer2015_2/b.jpg`, creation_timestamp: t('2015-07-02T00:00:00Z') },
      { uri: `${P}/media/Beach_1/1.jpg`, creation_timestamp: t('2015-06-01T12:00:00Z') },
      { uri: `${P}/media/Summer2015_2/a.jpg`, creation_timestamp: t('2015-07-01T00:00:00Z') },
    ],
  }),
  [`${ROOT}/${P}/media/Summer2015_2/a.jpg`]: 'j',
  [`${ROOT}/${P}/media/Summer2015_2/b.jpg`]: 'j',
  // Facebook's own album: the photo already in a post, and one that wasn't, which comes on its own.
  [`${ROOT}/${P}/album/1.json`]: JSON.stringify({
    name: 'Mobile uploads',
    photos: [
      { uri: `${P}/media/Mobileuploads_9/9.jpg`, creation_timestamp: t('2019-02-02T08:00:00Z') },
      { uri: `${P}/media/Mobileuploads_9/10.jpg`, creation_timestamp: t('2019-03-03T08:00:00Z'), description: 'Snow' },
    ],
  }),
  [`${ROOT}/${P}/media/Mobileuploads_9/10.jpg`]: 'j',
  // A video that wasn't in a post.
  [`${ROOT}/${P}/your_videos.json`]: JSON.stringify({ videos_v2: [{ uri: `${P}/media/videos/v.mp4`, creation_timestamp: t('2020-05-05T00:00:00Z'), description: 'Birthday' }] }),
  [`${ROOT}/${P}/media/videos/v.mp4`]: 'v',
  // My posts in groups and other people's posts on my timeline aren't read.
  [`${ROOT}/your_facebook_activity/groups/your_posts_in_groups.json`]: JSON.stringify({ group_posts_v2: [{ timestamp: t('2021-01-01T00:00:00Z'), data: [{ post: 'In a group' }] }] }),
  [`${ROOT}/${P}/other_people's_posts_to_your_timeline.json`]: JSON.stringify({ wall_posts_sent_to_you_v2: [{ timestamp: t('2021-01-01T00:00:00Z'), data: [{ post: 'Happy birthday!' }] }] }),
  // A story.
  [`${ROOT}/your_facebook_activity/stories/archived_stories.json`]: JSON.stringify({ archived_stories_v2: [{ timestamp: t('2022-02-02T00:00:00Z'), attachments: [{ data: [media('your_facebook_activity/stories/media/s.jpg', '2022-02-02T00:00:00Z')] }] }] }),
  [`${ROOT}/your_facebook_activity/stories/media/s.jpg`]: 'j',
  [`${ROOT}/connections/friends/your_friends.json`]: JSON.stringify({ friends_v2: [{ name: 'Ana KovaÄ\u008d', timestamp: 1 }, { name: 'Bilal', timestamp: 2 }] }),
  [`${ROOT}/connections/friends/removed_friends.json`]: JSON.stringify({ deleted_friends_v2: [{ name: 'Gone', timestamp: 3 }] }),
};

describe('reading a Facebook download', () => {
  it('finds my posts, albums, loose photos and videos and stories, newest first, each photo once', async () => {
    const d = await readFacebook(archive(FILES));
    expect(d.found).toBe(true);
    expect(d.items.map((i) => [i.kind, new Date(i.at).toISOString().slice(0, 10), i.text, i.media.map((m) => m.path.split('/').pop())])).toEqual([
      ['story', '2022-02-02', '', ['s.jpg']],
      ['other', '2020-05-05', 'Birthday', ['v.mp4']],
      ['other', '2019-03-03', 'Snow', ['10.jpg']],
      ['post', '2019-02-02', 'On the photo', ['9.jpg']],
      ['post', '2016-01-01', 'Worth reading\n\nhttps://example.org/a', []],
      // The album's photos that weren't in the post, in order, at the newest one's date.
      ['album', '2015-07-02', 'Summer 2015', ['a.jpg', 'b.jpg']],
      ['post', '2015-06-01', 'Beach', ['1.jpg', '2.jpg', '3.mp4']],
      ['post', '2012-03-04', 'Café day', []],
    ]);
    expect(d.items.find((i) => i.text === 'Beach')!.media.map((m) => m.type)).toEqual(['image', 'image', 'video']);
  });

  it('keeps friends’ names to invite, decoded, and nothing from removed friends', async () => {
    expect((await readFacebook(archive(FILES))).friends).toEqual(['Ana Kovač', 'Bilal']);
  });

  it('gives each item the same id every time, so a second import skips it', async () => {
    const a = (await readFacebook(archive(FILES))).items.map((i) => i.id);
    const b = (await readFacebook(archive(FILES))).items.map((i) => i.id);
    expect(a).toEqual(b);
    expect(new Set(a).size).toBe(a.length);
  });

  it('splits a post or album of more than 20 photos into posts of up to 20', async () => {
    const photos = Array.from({ length: 45 }, (_, i) => ({ uri: `album_x/${i}.jpg`, creation_timestamp: t('2014-01-01T00:00:00Z') + i }));
    const files: Record<string, string | number> = { 'posts/album/0.json': JSON.stringify({ name: 'Wedding', photos }) };
    photos.forEach((p) => (files[p.uri] = 'j'));
    const d = await readFacebook(archive(files));
    expect(d.items.map((i) => [i.text, i.media.length])).toEqual([
      ['Wedding', 5],
      ['Wedding', 20],
      ['Wedding', 20],
    ]);
  });

  it('reads the older layout (posts/your_posts_1.json, photos_and_videos/)', async () => {
    const d = await readFacebook(
      archive({
        'posts/your_posts_1.json': JSON.stringify([{ timestamp: t('2011-01-01T00:00:00Z'), data: [{ post: 'Old' }], attachments: [{ data: [media('photos_and_videos/TimelinePhotos_1/1.jpg', '2011-01-01T00:00:00Z')] }] }]),
        'photos_and_videos/TimelinePhotos_1/1.jpg': 'j',
        'friends_and_followers/friends.json': JSON.stringify({ friends_v2: [{ name: 'Ana' }] }),
      }),
    );
    expect(d.items.map((i) => [i.text, i.media.length])).toEqual([['Old', 1]]);
    expect(d.friends).toEqual(['Ana']);
  });

  it('counts what can’t be imported, and says when the files aren’t a Facebook download in JSON', async () => {
    const d = await readFacebook(
      archive({
        'p/your_posts_1.json': JSON.stringify([{ timestamp: t('2013-01-01T00:00:00Z'), attachments: [{ data: [media('m/a.heic', '2013-01-01T00:00:00Z'), media('m/gone.jpg', '2013-01-01T00:00:00Z'), media('m/big.mp4', '2013-01-01T00:00:00Z')] }] }]),
        'm/a.heic': 'h',
        'm/big.mp4': 600 * 1024 * 1024,
      }),
    );
    expect(d.skipped).toEqual({ unsupported: 1, missing: 1, tooBig: 1 });
    expect(d.items).toEqual([]);
    expect((await readFacebook(archive({ 'x/index.html': '<html>' }))).found).toBe(false);
  });
});
