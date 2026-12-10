import { fireEvent, render, screen } from '@testing-library/react-native';
import { router } from 'expo-router';

import { ProfileFeed } from '@/components/profile-feed';
import { openViewer } from '@/lib/feed-store';
import { openVideo } from '@/lib/video';

// Owner 2026-12-10 (v1.4.1): the Media tab shows a list (the posts, the normal view) or a grid, a gallery of every
// photo and video where a photo opens the viewer and I slide through all of them.
jest.setTimeout(20_000);

jest.mock('expo-router', () => ({
  router: { push: jest.fn(), back: jest.fn() },
  useFocusEffect: (fn: () => void) => jest.requireActual('react').useEffect(fn, [fn]),
}));
jest.mock('@/api/client', () => ({}));
jest.mock('@/lib/addressbook', () => ({
  ...jest.requireActual('@/lib/addressbook'),
  loadAddressBook: async () => ({ circleDefs: jest.requireActual('@/lib/addressbook').STARTER_CIRCLES, contacts: {} }),
}));
const img = (k: string) => ({ objectKey: k, url: `https://x/${k}`, previewKey: `${k}-p`, previewUrl: `https://x/${k}-p`, type: 'image', width: 1, height: 1, durationMs: 0 });
const vid = (k: string) => ({ ...img(k), type: 'video', durationMs: 65000 });
const post = (id: string, text: string, media: object[]) => ({ postId: id, text, media, authorId: 'me', mine: true, createdAtMs: 0 });
jest.mock('@/lib/posts', () => ({
  ...jest.requireActual('@/lib/posts'),
  fetchAuthorPosts: async () => ({
    posts: [post('p1', 'beach day', [img('a'), img('b')]), post('p2', 'just words', []), post('p3', 'a clip', [vid('c')]), post('p4', 'sunset', [img('d')])],
    hasMore: false,
  }),
  fetchPostYears: async () => [],
}));
jest.mock('@/lib/feed-store', () => ({ ...jest.requireActual('@/lib/feed-store'), openViewer: jest.fn() }));
jest.mock('@/lib/video', () => ({ ...jest.requireActual('@/lib/video'), openVideo: jest.fn() }));
jest.mock('@/lib/thread', () => ({ fetchUserReplies: async () => [] }));
jest.mock('@/lib/shelf', () => ({ ...jest.requireActual('@/lib/shelf'), fetchShelf: async () => [] }));
jest.mock('@/lib/toast', () => ({ showToast: jest.fn() }));
jest.mock('@/components/keyboard-spacer', () => ({ KeyboardSpacer: () => null }));
jest.mock('@/components/post-card', () => {
  const { Text } = jest.requireActual('react-native');
  return { PostCard: ({ post }: { post: { text: string } }) => <Text>{post.text}</Text> };
});
jest.mock('@/components/reply-card', () => ({ ReplyCard: () => null }));
jest.mock('@/components/post-actions', () => ({ usePostActions: () => ({ cardProps: () => ({}), sheet: null }) }));

const account = { userId: 'me', handle: 'me' } as never;

async function openMedia() {
  await render(<ProfileFeed account={account} userId="me" name="Me" />);
  await screen.findByText('beach day');
  await fireEvent.press(screen.getByRole('tab', { name: 'Media' }));
}

describe('the Media tab', () => {
  beforeEach(() => jest.clearAllMocks());

  it('starts as a list of the posts with photos or videos', async () => {
    await openMedia();
    expect(screen.getByText('beach day')).toBeTruthy();
    expect(screen.queryByText('just words')).toBeNull();
    expect(screen.getByRole('button', { name: 'List' }).props.accessibilityState).toEqual({ selected: true });
    expect(screen.queryByLabelText(/^Photo \d+ of \d+$/)).toBeNull();
  });

  it('as a grid, shows every photo and video as a square, and a photo opens the viewer on all the photos', async () => {
    await openMedia();
    await fireEvent.press(screen.getByRole('button', { name: 'Grid' }));
    expect(screen.getByRole('button', { name: 'Grid' }).props.accessibilityState).toEqual({ selected: true });
    expect(screen.queryByText('beach day')).toBeNull();
    expect(screen.getAllByLabelText(/^Photo \d+ of 3$/)).toHaveLength(3);
    expect(screen.getByLabelText('Play video, 1:05')).toBeTruthy();

    await fireEvent.press(screen.getByLabelText('Photo 3 of 3'));
    expect(openViewer).toHaveBeenCalledWith([expect.objectContaining({ objectKey: 'a' }), expect.objectContaining({ objectKey: 'b' }), expect.objectContaining({ objectKey: 'd' })], 2);
    expect(router.push).toHaveBeenCalledWith('/viewer');

    await fireEvent.press(screen.getByLabelText('Play video, 1:05'));
    expect(openVideo).toHaveBeenCalledWith(expect.objectContaining({ objectKey: 'c' }));
    expect(router.push).toHaveBeenCalledWith('/video');

    await fireEvent.press(screen.getByRole('button', { name: 'List' }));
    expect(screen.getByText('beach day')).toBeTruthy();
  });

  it('has no list or grid choice on the other tabs', async () => {
    await render(<ProfileFeed account={account} userId="me" name="Me" />);
    await screen.findByText('beach day');
    expect(screen.queryByRole('button', { name: 'Grid' })).toBeNull();
  });
});
