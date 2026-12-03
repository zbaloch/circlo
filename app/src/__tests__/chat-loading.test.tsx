import { fireEvent, render, screen } from '@testing-library/react-native';

import { ChatScreen } from '@/app/chat/[id]';
import { PAGE, refreshed, type ChatMessage, type Conversation } from '@/lib/messaging';

// Owner 2026-12-02: "messages load and then ui scrolls down… there is no loading indicator or skeleton… at times the
// chat is empty maybe server didnt respond". A chat opens on its latest page at the bottom, loads older ones as I scroll
// back, shows placeholders until the server answers, and says when it couldn't load.

jest.mock('expo-router', () => ({
  router: { push: jest.fn(), replace: jest.fn(), back: jest.fn() },
  useLocalSearchParams: () => ({ id: 'g1' }),
  useNavigation: () => ({ setOptions: jest.fn() }),
  // The screen loads when it comes into focus.
  useFocusEffect: (effect: () => void | (() => void)) => {
    jest.requireActual('react').useEffect(effect, [effect]);
  },
  Redirect: () => null,
}));
jest.mock('@/api/client', () => ({}));
jest.mock('expo-image-picker', () => ({}));
jest.mock('@/components/post-media', () => ({ MediaGrid: () => null }));
jest.mock('@/components/chat-title', () => ({ ChatTitle: () => null }));
jest.mock('@/components/keyboard-spacer', () => ({ KeyboardSpacer: () => null }));
jest.mock('@/components/paste-image', () => ({ PasteImageButton: () => null, PasteListener: () => null }));
jest.mock('@/lib/toast', () => ({ showToast: jest.fn() }));
jest.mock('@/components/swipe-to-reply', () => ({ SwipeToReply: ({ children }: { children: React.ReactNode }) => children }));
jest.mock('@/components/ui/dialog-host', () => ({ DialogHost: () => null }));
const account = { userId: 'me', handle: 'me' };
jest.mock('@/lib/session', () => ({ useSession: () => ({ status: 'signedIn', account }) }));
jest.mock('@/lib/me', () => ({ useMe: () => null }));
jest.mock('@/lib/live', () => ({ onLiveChange: () => () => {} }));
jest.mock('@/lib/blocks', () => ({
  blockUser: jest.fn(),
  refreshBlocked: jest.fn(async () => {}),
  useBlocked: () => new Set<string>(),
  visibleMessages: (m: unknown[]) => m,
}));

const mockSync = jest.fn<Promise<void>, unknown[]>();
const mockOlder = jest.fn<Promise<boolean>, unknown[]>();
let mockConvs: Conversation[] = [];
jest.mock('@/lib/messaging', () => ({
  ...jest.requireActual('@/lib/messaging'),
  useConversations: () => mockConvs,
  syncMessaging: (...a: unknown[]) => mockSync(...a),
  loadOlder: (...a: unknown[]) => mockOlder(...a),
  markRead: jest.fn(),
}));

const message = (seq: number, text = `m${seq}`): ChatMessage => ({
  seq,
  messageId: `m${seq}`,
  senderUser: 'bo',
  text,
  media: [],
  createdAtMs: Date.UTC(2026, 10, 20, 9, seq),
  mine: false,
});

const conversation = (over: Partial<Conversation> = {}): Conversation => ({
  groupId: 'g1',
  name: null,
  members: ['bo'],
  people: { bo: { name: 'Bo', handle: 'bo' } },
  readSeq: 0,
  unread: 0,
  messages: [],
  loaded: true,
  hasOlder: false,
  active: true,
  updatedAtMs: 0,
  ...over,
});

/** Scrolls the chat back to its oldest loaded message (the far end of the inverted list), as a person would. */
async function scrollBack() {
  const list = screen.getByTestId('chat-messages');
  await fireEvent(list, 'layout', { nativeEvent: { layout: { x: 0, y: 0, width: 400, height: 600 } } });
  await fireEvent(list, 'contentSizeChange', 400, 700);
  await fireEvent.scroll(list, {
    nativeEvent: { contentOffset: { x: 0, y: 100 }, contentSize: { width: 400, height: 700 }, layoutMeasurement: { width: 400, height: 600 } },
  });
}

describe('a chat loading', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockConvs = [];
  });

  it('shows placeholders, not "Say hello", until the server answers', async () => {
    mockSync.mockReturnValue(new Promise(() => {}));
    await render(<ChatScreen />);
    expect(screen.getByLabelText('Loading messages')).toBeTruthy();
    // In the inbox but not opened yet: still placeholders.
    mockConvs = [conversation({ loaded: false })];
    await render(<ChatScreen />);
    expect(screen.getByLabelText('Loading messages')).toBeTruthy();
    expect(screen.queryByText(/Say hello/)).toBeNull();
  });

  it('says so when it couldn’t load, and tries again', async () => {
    mockSync.mockRejectedValueOnce(new Error('offline'));
    mockConvs = [conversation({ loaded: false })];
    await render(<ChatScreen />);
    expect(await screen.findByText('Couldn’t load this chat.')).toBeTruthy();
    expect(screen.queryByText(/Say hello/)).toBeNull();

    mockSync.mockResolvedValueOnce(undefined);
    await fireEvent.press(screen.getByText('Try again'));
    expect(mockSync).toHaveBeenCalledTimes(2);
    // The server answered: an empty chat now says hello.
    mockConvs = [conversation()];
    await render(<ChatScreen />);
    expect(await screen.findByText(/Say hello/)).toBeTruthy();
  });

  it('a chat that isn’t in my inbox once the server answers is not available', async () => {
    mockSync.mockResolvedValue(undefined);
    await render(<ChatScreen />);
    expect(await screen.findByText('Chat not available')).toBeTruthy();
  });

  it('opens at the newest message without scrolling there, and loads older ones while scrolling back', async () => {
    mockSync.mockResolvedValue(undefined);
    mockOlder.mockResolvedValue(true);
    mockConvs = [conversation({ messages: [message(1), message(2), message(3)], hasOlder: true })];
    await render(<ChatScreen />);
    // Newest first in an inverted list: it starts at the bottom, on the newest message.
    expect(screen.getAllByText(/^m\d$/).map((t) => String(t.props.children))).toEqual(['m3', 'm2', 'm1']);

    await scrollBack();
    expect(mockOlder).toHaveBeenCalledWith(account, 'g1');
  });

  it('an earlier page that fails to load can be tried again', async () => {
    mockSync.mockResolvedValue(undefined);
    mockOlder.mockRejectedValueOnce(new Error('offline'));
    mockConvs = [conversation({ messages: [message(1)], hasOlder: true })];
    await render(<ChatScreen />);
    await scrollBack();
    expect(await screen.findByText('Couldn’t load earlier messages.')).toBeTruthy();
    // Scrolling doesn't retry by itself; the button does.
    await scrollBack();
    expect(mockOlder).toHaveBeenCalledTimes(1);
    mockOlder.mockResolvedValueOnce(true);
    await fireEvent.press(screen.getByText('Try again'));
    expect(mockOlder).toHaveBeenCalledTimes(2);
  });

  it('with nothing older, scrolling back asks for nothing', async () => {
    mockSync.mockResolvedValue(undefined);
    mockConvs = [conversation({ messages: [message(1)], hasOlder: false })];
    await render(<ChatScreen />);
    await scrollBack();
    expect(mockOlder).not.toHaveBeenCalled();
  });
});

describe('what an open chat holds after a refresh', () => {
  const seqs = (c: { messages: ChatMessage[] }) => c.messages.map((m) => m.seq);
  const range = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => message(from + i));

  it('opened for the first time: the latest page, and whether there is more before it', () => {
    const full = refreshed({ messages: [], loaded: false, hasOlder: false }, { latest: range(51, 50 + PAGE) });
    expect(full.loaded).toBe(true);
    expect(full.hasOlder).toBe(true);
    const short = refreshed({ messages: [], loaded: false, hasOlder: false }, { latest: range(1, 3) });
    expect(short.hasOlder).toBe(false);
    expect(seqs(short)).toEqual([1, 2, 3]);
  });

  it('a message I sent from elsewhere before opening the chat doesn’t hide its history', () => {
    // Sent from the share sheet: the chat held only that message.
    const next = refreshed({ messages: [message(9)], loaded: false, hasOlder: false }, { latest: range(5, 9) });
    expect(seqs(next)).toEqual([5, 6, 7, 8, 9]);
  });

  it('already open: what came after the last message, keeping the older pages I scrolled back through', () => {
    const next = refreshed({ messages: range(1, 5), loaded: true, hasOlder: true }, { after: range(6, 7) });
    expect(seqs(next)).toEqual([1, 2, 3, 4, 5, 6, 7]);
    expect(next.hasOlder).toBe(true);
  });
});
