import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';

import ThreadScreen from '@/app/post/[id]';

// Owner 2026-12-05: replies are written Facebook style, in a box under the post (a field, then the Reply button),
// not on a screen of their own. Answering a reply uses the same box, saying whom it answers.

let mockParams: Record<string, string> = { id: 'p1' };
jest.mock('expo-router', () => ({
  router: { push: jest.fn(), back: jest.fn() },
  useLocalSearchParams: () => mockParams,
  useFocusEffect: (effect: () => void | (() => void)) => {
    jest.requireActual('react').useEffect(effect, [effect]);
  },
}));
jest.mock('@/api/client', () => ({}));
jest.mock('@/components/post-card', () => ({ PostDetail: () => null }));
jest.mock('@/components/keyboard-spacer', () => ({ KeyboardSpacer: () => null }));
jest.mock('@/components/post-actions', () => ({
  openProfile: jest.fn(),
  authorName: () => ({ name: 'Me' }),
  usePostActions: () => ({ cardProps: () => ({}), sheet: null }),
}));
jest.mock('@/lib/addressbook', () => ({ loadAddressBook: jest.fn(() => new Promise(() => {})) }));
const post = { postId: 'p1', replyCount: 1, mine: false, likedByMe: false };
const mockPutPost = jest.fn();
jest.mock('@/lib/feed-store', () => ({ putPost: (p: unknown) => mockPutPost(p), usePost: () => post }));
jest.mock('@/lib/posts', () => ({ fetchPost: jest.fn() }));
jest.mock('@/lib/me', () => ({ useMe: () => ({ avatarUrl: undefined }) }));
// One account object, as the real session keeps: a new one each render would reload the replies forever.
const mockSession = { status: 'signedIn', account: { userId: 'me', handle: 'me' } };
jest.mock('@/lib/session', () => ({ useSession: () => mockSession }));
jest.mock('@/lib/live', () => ({ onLiveChange: () => () => {} }));
jest.mock('@/lib/delivered', () => ({ clearDelivered: jest.fn() }));
const mockAlert = jest.fn();
jest.mock('@/lib/dialog', () => ({ showAlert: (...a: unknown[]) => mockAlert(...a) }));

const reply = (replyId: string, text: string, over: object = {}) => ({
  replyId,
  authorId: 'bo',
  authorName: 'Bo',
  authorHandle: 'bo',
  text,
  createdAtMs: 0,
  likeCount: 0,
  likedByMe: false,
  mine: false,
  ...over,
});
const mockSend = jest.fn();
jest.mock('@/lib/thread', () => ({
  ...jest.requireActual('@/lib/thread'),
  fetchReplies: async () => [reply('r1', 'Count me in')],
  fetchLikers: jest.fn(async () => []),
  sendReply: (...a: unknown[]) => mockSend(...a),
}));

beforeEach(() => {
  jest.clearAllMocks();
  mockParams = { id: 'p1' };
});

describe('the reply box under a post', () => {
  it('has a field and a Reply button, which waits for something to send', async () => {
    await render(<ThreadScreen />);
    expect(await screen.findByText('Count me in')).toBeTruthy();
    expect(screen.getByPlaceholderText('Write a reply…')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Reply' })).toBeDisabled();
    await fireEvent.changeText(screen.getByLabelText('Write a reply'), '   ');
    expect(screen.getByRole('button', { name: 'Reply' })).toBeDisabled();
  });

  it('sends the reply to the post, shows it at once and empties the field', async () => {
    mockSend.mockResolvedValue(reply('r2', 'See you there', { authorId: 'me', authorName: 'Me', mine: true }));
    await render(<ThreadScreen />);
    await screen.findByText('Count me in');
    await fireEvent.changeText(screen.getByLabelText('Write a reply'), 'See you there');
    await fireEvent.press(screen.getByRole('button', { name: 'Reply' }));
    await waitFor(() => expect(screen.getByText('See you there')).toBeTruthy());
    expect(mockSend).toHaveBeenCalledWith({ userId: 'me', handle: 'me' }, post, 'See you there', undefined);
    expect(mockPutPost).toHaveBeenCalledWith({ ...post, replyCount: 2 });
    expect(screen.getByLabelText('Write a reply').props.value).toBe('');
  });

  it('answers a reply from the same box, saying whom, and can stop answering it', async () => {
    mockSend.mockResolvedValue(reply('r3', 'Yes!', { authorId: 'me', mine: true }));
    await render(<ThreadScreen />);
    await screen.findByText('Count me in');
    await fireEvent.press(screen.getByRole('button', { name: 'Reply to Bo' }));
    expect(screen.getByText('Replying to Bo')).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'Stop replying to Bo' }));
    expect(screen.queryByText('Replying to Bo')).toBeNull();

    await fireEvent.press(screen.getByRole('button', { name: 'Reply to Bo' }));
    await fireEvent.changeText(screen.getByLabelText('Write a reply'), 'Yes!');
    await fireEvent.press(screen.getByRole('button', { name: 'Reply' }));
    await waitFor(() => expect(mockSend).toHaveBeenCalledWith(expect.anything(), post, 'Yes!', 'r1'));
    await waitFor(() => expect(screen.queryByText('Replying to Bo')).toBeNull());
  });

  it('keeps what I wrote when it can’t be sent', async () => {
    mockSend.mockRejectedValue(new Error('offline'));
    await render(<ThreadScreen />);
    await screen.findByText('Count me in');
    await fireEvent.changeText(screen.getByLabelText('Write a reply'), 'Hello');
    await fireEvent.press(screen.getByRole('button', { name: 'Reply' }));
    await waitFor(() => expect(mockAlert).toHaveBeenCalledWith('Couldn’t send reply', 'Check your connection and try again.'));
    expect(screen.getByLabelText('Write a reply').props.value).toBe('Hello');
  });

  it('opens ready to type when it comes from a post’s reply icon (write=1)', async () => {
    mockParams = { id: 'p1', write: '1' };
    await render(<ThreadScreen />);
    expect(screen.getByLabelText('Write a reply').props.autoFocus).toBe(true);
  });
});
