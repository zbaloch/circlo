import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { Platform } from 'react-native';

import ImportHub, { IMPORT_PAGES } from '@/app/import/index';
import ImportFacebookScreen from '@/app/import/facebook';
import ImportScreen from '@/app/import/instagram';
import ImportSnapchatScreen from '@/app/import/snapchat';
import type { RunDeps } from '@/lib/import-run';
import type { Archive } from '@/lib/zip-reader';

// Import → Instagram (owner 2026-12-04, v1.4): pick the download, choose who sees the posts while
// importing (owner: a default for the whole import first, then Only me, Family, Friends… for parts), import.
const mockPush = jest.fn();
const mockBack = jest.fn();
const mockReplace = jest.fn();
let mockCanGoBack = true;
jest.mock('expo-router', () => ({
  router: { push: (p: unknown) => mockPush(p), back: () => mockBack(), replace: (p: unknown) => mockReplace(p), canGoBack: () => mockCanGoBack },
  useFocusEffect: (fn: () => void) => jest.requireActual('react').useEffect(fn, [fn]),
}));
jest.mock('@/api/client', () => ({}));
const mockOpenLink = jest.fn();
jest.mock('@/lib/links', () => ({ openLink: (u: string) => mockOpenLink(u) }));
jest.mock('@/lib/session', () => ({ useSession: () => ({ status: 'signedIn', account: { userId: 'me' } }) }));
jest.mock('@/lib/addressbook', () => ({
  ...jest.requireActual('@/lib/addressbook'),
  loadAddressBook: async () => ({ contacts: {}, circleDefs: [{ id: 1, name: 'Family', membersVisible: true }, { id: 2, name: 'Close Friends', membersVisible: true }] }),
}));
jest.mock('@/lib/storage-usage', () => ({ ...jest.requireActual('@/lib/storage-usage'), fetchStorage: async () => ({ usedBytes: 0 }) }));

const t = (iso: string) => Date.parse(iso) / 1000;
const FILES: Record<string, string> = {
  'ig/your_instagram_activity/media/posts_1.json': JSON.stringify([
    { media: [{ uri: 'media/posts/201905/a.jpg', creation_timestamp: t('2019-05-01T18:30:00Z'), title: 'Sunset' }] },
    { media: [{ uri: 'media/posts/202207/b.jpg', creation_timestamp: t('2022-07-01T09:00:00Z'), title: 'Trip' }] },
  ]),
  'ig/your_instagram_activity/media/stories.json': JSON.stringify({ ig_stories: [{ uri: 'media/stories/202401/s.jpg', creation_timestamp: t('2024-01-05T08:00:00Z') }] }),
  'ig/connections/followers_and_following/close_friends.json': JSON.stringify({ relationships_close_friends: [{ string_list_data: [{ value: 'ana.k' }] }] }),
  'ig/media/posts/201905/a.jpg': 'jpeg',
  'ig/media/posts/202207/b.jpg': 'jpeg',
  'ig/media/stories/202401/s.jpg': 'jpeg',
};
const mockArchive: Archive = {
  paths: Object.keys(FILES),
  size: (p) => FILES[p].length,
  blob: async (p) => new Blob([FILES[p]]),
  text: async (p) => FILES[p],
};
const mockSent: Parameters<RunDeps['create']>[0][] = [];
let mockPicked: Archive | null = mockArchive;
jest.mock('@/lib/import-web', () => ({
  IMPORT_FREE_BYTES: 5 * 1024 ** 3,
  pickDownload: async () => mockPicked,
  fetchImports: async () => [],
  loadDone: async () => new Set(),
  removeImported: jest.fn(),
  browserDeps: (): RunDeps => ({
    read: async () => new Blob(['x']),
    prepare: async (_f, type) => ({ type, full: {}, preview: {}, durationMs: 0 }) as never,
    upload: async (items) => items.map(() => ({ type: 'image', objectKey: 'k', previewKey: 'p', width: 1, height: 1, durationMs: 0 })),
    create: async (body) => {
      mockSent.push(body);
      return true;
    },
    sha256: async (s) => s,
    done: new Set(),
    remember: async () => undefined,
    sleep: async () => undefined,
  }),
}));

beforeEach(() => {
  mockSent.length = 0;
  mockBack.mockClear();
  mockReplace.mockClear();
  mockCanGoBack = true;
  mockPicked = mockArchive;
  jest.replaceProperty(Platform, 'OS', 'web');
});

describe('importing from Instagram', () => {
  // Owner 2026-12-05: Meta makes the download hard to find, so the screen links straight to it.
  it('links straight to Instagram’s Download your information page, on the web and on phones', async () => {
    await render(<ImportScreen />);
    await fireEvent.press(screen.getByRole('button', { name: 'Open Instagram’s download page' }));
    expect(mockOpenLink).toHaveBeenLastCalledWith('https://accountscenter.instagram.com/info_and_permissions/dyi/');
    expect(screen.getByText(/Format: JSON \(not HTML\)/)).toBeTruthy();
    jest.replaceProperty(Platform, 'OS', 'ios');
    await render(<ImportScreen />);
    await fireEvent.press(screen.getByRole('button', { name: 'Open Instagram’s download page' }));
    expect(mockOpenLink).toHaveBeenCalledTimes(2);
  });

  it('phones point to the web app, where the download can be read', async () => {
    jest.replaceProperty(Platform, 'OS', 'android');
    await render(<ImportScreen />);
    expect(screen.getByText(/open app\.hellocirclo\.com, sign in, and choose Import in the menu, then Instagram/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Choose your download/ })).toBeNull();
  });

  it('reads the download, starts as Only me with stories off, and imports with the audience chosen for everything', async () => {
    await render(<ImportScreen />);
    await fireEvent.press(screen.getByRole('button', { name: 'Choose your download (zip files)' }));
    await waitFor(() => expect(screen.getByText('Your Instagram')).toBeTruthy());
    expect(screen.getByText(/2 posts, 1 stories/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Import 2 posts' })).toBeTruthy();

    // The whole import's audience, chosen first: Family.
    await fireEvent.press(screen.getByRole('button', { name: 'Who sees everything you import' }));
    await fireEvent.press(screen.getByRole('checkbox', { name: /Family/ }));
    await fireEvent.press(screen.getByRole('button', { name: 'Done' }));

    await fireEvent.press(screen.getByRole('button', { name: 'Import 2 posts' }));
    await waitFor(() => expect(screen.getByText('Import finished')).toBeTruthy());
    expect(mockSent.map((s) => [s.text, s.at, s.audience])).toEqual([
      ['Trip', '2022-07-01T09:00:00.000Z', { kind: 'circles', ids: [1] }],
      ['Sunset', '2019-05-01T18:30:00.000Z', { kind: 'circles', ids: [1] }],
    ]);
    expect(screen.getByText('2 posts imported.')).toBeTruthy();
    // Close Friends to invite, from the download, on this device only.
    expect(screen.getByText('@ana.k')).toBeTruthy();
    await act(async () => fireEvent.press(screen.getByRole('button', { name: 'Get my invite link' })));
    expect(mockPush).toHaveBeenCalledWith('/invite');

    // Done goes back, or to Settings when the page was opened (or reloaded) here and there's nothing to go back to.
    await fireEvent.press(screen.getByRole('button', { name: 'Done' }));
    expect(mockBack).toHaveBeenCalledTimes(1);
    mockCanGoBack = false;
    await fireEvent.press(screen.getByRole('button', { name: 'Done' }));
    expect(mockBack).toHaveBeenCalledTimes(1);
    expect(mockReplace).toHaveBeenCalledWith('/settings');
  });

  it('a year can have its own audience, and one can be left out', async () => {
    await render(<ImportScreen />);
    await fireEvent.press(screen.getByRole('button', { name: 'Choose your download (zip files)' }));
    await waitFor(() => expect(screen.getByText('Your Instagram')).toBeTruthy());
    await fireEvent.press(screen.getByRole('button', { name: 'Who sees your posts from 2019' }));
    await fireEvent.press(screen.getByRole('radio', { name: /Everyone/ }));
    await fireEvent.press(screen.getByRole('checkbox', { name: 'Import 2022' }));
    await fireEvent.press(screen.getByRole('button', { name: 'Import 1 post' }));
    await waitFor(() => expect(screen.getByText('Import finished')).toBeTruthy());
    expect(mockSent.map((s) => [s.text, s.audience])).toEqual([['Sunset', { kind: 'everyone' }]]);
  });

  it('says so when the files aren’t an Instagram download in JSON', async () => {
    mockPicked = { paths: ['x/index.html'], size: () => 1, blob: async () => new Blob(['']), text: async () => '<html>' };
    await render(<ImportScreen />);
    await fireEvent.press(screen.getByRole('button', { name: 'Choose your download (zip files)' }));
    await waitFor(() => expect(screen.getByText(/doesn’t look like your Instagram download in JSON/)).toBeTruthy());
  });
});

// Import → Facebook (owner 2026-12-05, v1.4): the same screen, with Facebook's page, steps and kinds.
const FB: Record<string, string> = {
  'fb/your_facebook_activity/posts/your_posts__check_ins__photos_and_videos_1.json': JSON.stringify([
    { timestamp: t('2012-03-04T10:00:00Z'), data: [{ post: 'First status' }] },
    { timestamp: t('2015-06-01T12:00:00Z'), data: [{ post: 'Beach' }], attachments: [{ data: [{ media: { uri: 'your_facebook_activity/posts/media/Beach_1/1.jpg', creation_timestamp: t('2015-06-01T12:00:00Z') } }] }] },
  ]),
  'fb/your_facebook_activity/posts/media/Beach_1/1.jpg': 'jpeg',
  'fb/your_facebook_activity/posts/album/0.json': JSON.stringify({ name: 'Summer', photos: [{ uri: 'your_facebook_activity/posts/media/Summer_2/a.jpg', creation_timestamp: t('2015-07-01T00:00:00Z') }] }),
  'fb/your_facebook_activity/posts/media/Summer_2/a.jpg': 'jpeg',
  'fb/connections/friends/your_friends.json': JSON.stringify({ friends_v2: [{ name: 'Ana Kovač' }, { name: 'Bilal' }] }),
};
const fbArchive: Archive = { paths: Object.keys(FB), size: (p) => FB[p].length, blob: async (p) => new Blob([FB[p]]), text: async (p) => FB[p] };

describe('importing from Facebook', () => {
  it('links straight to Facebook’s Download your information page and spells out the steps', async () => {
    await render(<ImportFacebookScreen />);
    expect(screen.getByText('Import from Facebook')).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'Open Facebook’s download page' }));
    expect(mockOpenLink).toHaveBeenLastCalledWith('https://accountscenter.facebook.com/info_and_permissions/dyi/');
    expect(screen.getByText(/Create export \(on some accounts it’s called Download or transfer information\), then choose your Facebook profile/)).toBeTruthy();
    expect(screen.getByText(/tick Posts \(it has your photos, videos and albums\) and Friends and followers/)).toBeTruthy();
    expect(screen.getByText(/Format: JSON \(not HTML\)/)).toBeTruthy();
    expect(screen.getByText(/7\. Come back here and choose all the zip files/)).toBeTruthy();
  });

  it('reads the download, imports posts of words only and albums at their dates, and lists friends to invite', async () => {
    mockPicked = fbArchive;
    await render(<ImportFacebookScreen />);
    await fireEvent.press(screen.getByRole('button', { name: 'Choose your download (zip files)' }));
    await waitFor(() => expect(screen.getByText('Your Facebook')).toBeTruthy());
    expect(screen.getByText(/2 posts, 1 albums/)).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'Import 3 posts' }));
    await waitFor(() => expect(screen.getByText('Import finished')).toBeTruthy());
    expect(mockSent.map((s) => [s.text, s.at, s.media.length, s.audience])).toEqual([
      ['Summer', '2015-07-01T00:00:00.000Z', 1, { kind: 'onlyMe' }],
      ['Beach', '2015-06-01T12:00:00.000Z', 1, { kind: 'onlyMe' }],
      ['First status', '2012-03-04T10:00:00.000Z', 0, { kind: 'onlyMe' }],
    ]);
    expect(screen.getByText('Invite your Facebook friends')).toBeTruthy();
    expect(screen.getByText(/Ana Kovač · Bilal/)).toBeTruthy();
  });
});

// Import → Snapchat (owner 2026-12-05, v1.4): saved Memories, with Snapchat's page and steps.
const SNAP: Record<string, string> = {
  'mydata/json/memories_history.json': JSON.stringify({ 'Saved Media': [{ Date: '2024-05-01 18:22:10 UTC', 'Media Type': 'Image', 'Download Link': 'https://app.snapchat.com/dmd/memories?mid=M1&sig=x' }] }),
  'mydata/memories/2024-05-01_M1-main.jpg': 'jpeg',
  'mydata/memories/2024-05-01_M1-overlay.png': 'png',
  'mydata/json/friends.json': JSON.stringify({ Friends: [{ Username: 'ana.k', 'Display Name': 'Ana K' }] }),
};
const snapArchive: Archive = { paths: Object.keys(SNAP), size: (p) => SNAP[p].length, blob: async (p) => new Blob([SNAP[p]]), text: async (p) => SNAP[p] };

describe('importing from Snapchat', () => {
  it('links straight to Snapchat’s My Data page and asks for the Memories themselves', async () => {
    await render(<ImportSnapchatScreen />);
    expect(screen.getByText('Import from Snapchat')).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'Open Snapchat’s download page' }));
    expect(mockOpenLink).toHaveBeenLastCalledWith('https://accounts.snapchat.com/accounts/downloadmydata');
    expect(screen.getByText(/Tick Export your Memories \(that puts the photos and videos themselves in the download\)/)).toBeTruthy();
  });

  it('reads the Memories and imports them at their dates', async () => {
    mockPicked = snapArchive;
    await render(<ImportSnapchatScreen />);
    await fireEvent.press(screen.getByRole('button', { name: 'Choose your download (zip files)' }));
    await waitFor(() => expect(screen.getByText('Your Snapchat')).toBeTruthy());
    expect(screen.getByText(/1 memories/)).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'Import 1 post' }));
    await waitFor(() => expect(screen.getByText('Import finished')).toBeTruthy());
    expect(mockSent.map((s) => [s.text, s.at, s.media.length])).toEqual([['', '2024-05-01T18:22:10.000Z', 1]]);
    expect(screen.getByText('Invite your Snapchat friends')).toBeTruthy();
  });

  it('asks for the Memories themselves when the download only lists them', async () => {
    mockPicked = { ...snapArchive, paths: ['mydata/json/memories_history.json', 'mydata/json/friends.json'] };
    await render(<ImportSnapchatScreen />);
    await fireEvent.press(screen.getByRole('button', { name: 'Choose your download (zip files)' }));
    await waitFor(() => expect(screen.getByText(/with Export your Memories ticked/)).toBeTruthy());
  });
});

// Import, from the side menu (owner 2026-12-05): one place for every network.
describe('the Import page', () => {
  it('lists Instagram, Facebook and Snapchat, each opening its own page', async () => {
    expect(IMPORT_PAGES.map((p) => [p.title, p.href])).toEqual([
      ['Instagram', '/import/instagram'],
      ['Facebook', '/import/facebook'],
      ['Snapchat', '/import/snapchat'],
    ]);
    await render(<ImportHub />);
    await fireEvent.press(screen.getByRole('link', { name: /^Snapchat/ }));
    expect(mockPush).toHaveBeenCalledWith('/import/snapchat');
  });
});
