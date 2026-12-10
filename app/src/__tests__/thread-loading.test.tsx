import { fireEvent, render, screen } from '@testing-library/react-native';

import ThreadScreen from '@/app/post/[id]';

// Owner 2026-12-02: "there are replies but while they are being loading it says no replies and suddenly shows replies".
// The replies under a post show placeholders until the server answers; a failed load says so (and tries again), never
// "No replies yet".

jest.mock('expo-router', () => ({
  router: { push: jest.fn() },
  useLocalSearchParams: () => ({ id: 'p1' }),
  useFocusEffect: (effect: () => void | (() => void)) => {
    jest.requireActual('react').useEffect(effect, [effect]);
  },
}));
jest.mock('@/api/client', () => ({}));
jest.mock('@/components/post-card', () => ({ PostDetail: () => null }));
jest.mock('@/components/keyboard-spacer', () => ({ KeyboardSpacer: () => null }));
jest.mock('@/lib/me', () => ({ useMe: () => null }));
jest.mock('@/components/post-actions', () => ({
  openProfile: jest.fn(),
  authorName: () => ({ name: 'Me' }),
  usePostActions: () => ({ cardProps: () => ({}), sheet: null }),
}));
jest.mock('@/lib/addressbook', () => ({ loadAddressBook: jest.fn(() => new Promise(() => {})) }));
const post = { postId: 'p1', replyCount: 2, mine: false, likedByMe: false };
jest.mock('@/lib/feed-store', () => ({ putPost: jest.fn(), usePost: () => post }));
jest.mock('@/lib/posts', () => ({ fetchPost: jest.fn() }));
// One session object, as the real provider keeps it between renders.
const mockSession = { status: 'signedIn', account: { userId: 'me', handle: 'me' } };
jest.mock('@/lib/session', () => ({ useSession: () => mockSession }));
jest.mock('@/lib/live', () => ({ onLiveChange: () => () => {} }));
jest.mock('@/lib/delivered', () => ({ clearDelivered: jest.fn() }));
const mockReplies = jest.fn();
jest.mock('@/lib/thread', () => ({
  ...jest.requireActual('@/lib/thread'),
  fetchReplies: () => mockReplies(),
  fetchLikers: jest.fn(async () => []),
}));

const reply = {
  replyId: 'r1',
  authorId: 'bo',
  authorName: 'Bo',
  authorHandle: 'bo',
  text: 'Count me in',
  createdAtMs: 0,
  likeCount: 0,
  likedByMe: false,
  mine: false,
};

describe('the replies under a post', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockReplies.mockReset();
  });

  it('show placeholders while they load, not "No replies yet"', async () => {
    mockReplies.mockReturnValue(new Promise(() => {}));
    await render(<ThreadScreen />);
    expect(screen.getByLabelText('Loading replies')).toBeTruthy();
    expect(screen.queryByText('No replies yet.')).toBeNull();
  });

  // Owner 2026-12-10: from a notification the first try often fails (the phone has just woken the app).
  it('try once more by themselves before saying they couldn’t load', async () => {
    mockReplies.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce([reply]);
    await render(<ThreadScreen />);
    expect(await screen.findByText('Count me in', {}, { timeout: 3000 })).toBeTruthy();
    expect(screen.queryByText('Couldn’t load the replies.')).toBeNull();
  });

  it('say when they couldn’t load, and try again', async () => {
    mockReplies.mockRejectedValueOnce(new Error('offline')).mockRejectedValueOnce(new Error('offline'));
    await render(<ThreadScreen />);
    expect(screen.getByLabelText('Loading replies')).toBeTruthy();
    expect(await screen.findByText('Couldn’t load the replies.', {}, { timeout: 3000 })).toBeTruthy();
    expect(screen.queryByText('No replies yet.')).toBeNull();

    mockReplies.mockResolvedValueOnce([reply]);
    await fireEvent.press(screen.getByText('Try again'));
    expect(await screen.findByText('Count me in')).toBeTruthy();
  });

  it('"No replies yet" only once the server says there are none', async () => {
    mockReplies.mockResolvedValueOnce([]);
    await render(<ThreadScreen />);
    expect(await screen.findByText('No replies yet.')).toBeTruthy();
  });
});
