import { act, fireEvent, render, screen } from '@testing-library/react-native';

import { ChatScreen } from '@/app/chat/[id]';
import { fromMessageRow, quoteLines, quoteOf, type ChatMessage, type Conversation } from '@/lib/messaging';
import { SWIPE_MAX, SWIPE_REPLY, swipeOffset, swipeReplies } from '@/lib/swipe';
import { clockTime } from '@/lib/view-logic';

type Btn = { text: string; onPress?: () => void };

jest.mock('expo-router', () => ({
  router: { push: jest.fn(), replace: jest.fn(), back: jest.fn() },
  useLocalSearchParams: () => ({ id: 'g1' }),
  useNavigation: () => ({ setOptions: jest.fn() }),
  useFocusEffect: jest.fn(),
  Redirect: () => null,
}));
jest.mock('@/api/client', () => ({}));
jest.mock('expo-image-picker', () => ({}));
jest.mock('@/components/post-media', () => ({ MediaGrid: () => null }));
jest.mock('@/components/chat-title', () => ({ ChatTitle: () => null }));
jest.mock('@/components/keyboard-spacer', () => ({ KeyboardSpacer: () => null }));
let mockPaste: ((m: unknown[]) => void) | undefined;
jest.mock('@/components/paste-image', () => ({
  PasteImageButton: ({ onImages }: { onImages: (m: unknown[]) => void }) => {
    mockPaste = onImages;
    return null;
  },
  PasteListener: () => null,
}));
const mockToast = jest.fn();
jest.mock('@/lib/toast', () => ({ showToast: (m: string) => mockToast(m) }));
jest.mock('@/lib/media', () => ({
  ...jest.requireActual('@/lib/media'),
  discardPicked: jest.fn(),
  discardPrepared: jest.fn(),
  prepare: jest.fn(async () => ({})),
  upload: jest.fn(async (p: unknown[]) => p.map(() => 'uploaded')),
}));
// The swipe needs Reanimated's native runtime; its maths is tested on its own below.
const mockSwipes: { enabled: boolean; onReply: () => void }[] = [];
jest.mock('@/components/swipe-to-reply', () => ({
  SwipeToReply: ({ children, ...props }: { children: React.ReactNode; enabled: boolean; onReply: () => void }) => {
    mockSwipes.push(props);
    return children;
  },
}));
jest.mock('@/components/ui/dialog-host', () => ({ DialogHost: () => null }));
const mockAlert = jest.fn();
jest.mock('@/lib/dialog', () => ({
  ...jest.requireActual('@/lib/dialog'),
  showAlert: (t: string, m?: string, b?: Btn[]) => mockAlert(t, m, b),
  dialogOpen: () => false,
  dismissDialog: jest.fn(),
}));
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

const mockSend = jest.fn(async () => {});
let mockConv: Conversation;
jest.mock('@/lib/messaging', () => ({
  ...jest.requireActual('@/lib/messaging'),
  useConversations: () => [mockConv],
  syncMessaging: jest.fn(async () => {}),
  markRead: jest.fn(),
  sendMessage: (...args: unknown[]) => mockSend(...(args as [])),
}));

const message = (seq: number, senderUser: string, text: string, extra: Partial<ChatMessage> = {}): ChatMessage => ({
  seq,
  messageId: `m${seq}`,
  senderUser,
  text,
  media: [],
  createdAtMs: Date.UTC(2026, 10, 20, 9, seq),
  mine: senderUser === 'me',
  ...extra,
});

const conversation = (messages: ChatMessage[]): Conversation => ({
  groupId: 'g1',
  name: null,
  members: ['bo'],
  people: { bo: { name: 'Bo', handle: 'bo' } },
  readSeq: 0,
  loaded: true,
  hasOlder: false,
  unread: 0,
  messages,
  active: true,
  updatedAtMs: 0,
});

describe('replying to a message in a chat', () => {
  beforeEach(() => jest.clearAllMocks());

  it('reads a reply’s quote from the server, and says who wrote it and what it said', () => {
    const m = fromMessageRow(
      {
        seq: 3,
        messageId: 'r',
        senderId: 'me',
        text: '8 works',
        media: [],
        replyTo: { messageId: 'q', available: true, senderId: 'bo', text: 'Dinner at 8?', mediaType: null },
        createdAt: '2026-11-20T10:00:00Z',
      },
      'me',
    );
    expect(m.replyTo).toEqual({ messageId: 'q', available: true, senderUser: 'bo', text: 'Dinner at 8?', mediaType: null });
    const name = (u: string) => (u === 'bo' ? 'Bo' : 'You');
    expect(quoteLines(m.replyTo!, name)).toEqual({ who: 'Bo', what: 'Dinner at 8?' });
    // A photo or video without words says what it is.
    expect(quoteLines({ messageId: 'q', available: true, senderUser: 'bo', text: '', mediaType: 'video' }, name).what).toBe('Video');
    expect(quoteLines(quoteOf(message(1, 'me', '', { media: [{ type: 'image' } as never] })), name)).toEqual({ who: 'You', what: 'Photo' });
    // Deleted, or from someone I blocked: nothing about it.
    expect(quoteLines({ messageId: 'q', available: false }, name)).toEqual({ who: null, what: 'Message unavailable' });
    expect(fromMessageRow({ seq: 1, messageId: 'a', senderId: 'bo', text: 'hi', media: [], createdAt: '2026-11-20T10:00:00Z' }, 'me').replyTo).toBeNull();
  });

  it('Reply in a message’s menu shows what I’m replying to, and sends the reply with it', async () => {
    mockConv = conversation([message(1, 'bo', 'Dinner at 8?'), message(2, 'bo', 'Or 9')]);
    await render(<ChatScreen />);
    await fireEvent.press(screen.getAllByLabelText('Message options').at(-1)!);
    const buttons: Btn[] = mockAlert.mock.calls[0][2];
    expect(buttons[0].text).toBe('Reply');
    await fireEvent(screen.getByLabelText('Message'), 'changeText', '8 works');
    await act(async () => buttons[0].onPress!());
    expect(await screen.findByText('Replying to Bo')).toBeTruthy();
    expect(screen.getAllByText('Dinner at 8?')).toHaveLength(2);

    await fireEvent.press(screen.getByLabelText('Send message'));
    expect(mockSend).toHaveBeenCalledWith(account, 'g1', '8 works', [], 'm1');
    expect(screen.queryByText('Replying to Bo')).toBeNull();
  });

  it('a reply can be cancelled before sending', async () => {
    mockConv = conversation([message(1, 'me', 'Dinner at 8?')]);
    await render(<ChatScreen />);
    await fireEvent.press(screen.getByLabelText('Message options'));
    await act(async () => mockAlert.mock.calls[0][2][0].onPress());
    expect(await screen.findByText('Replying to yourself')).toBeTruthy();
    await fireEvent.press(screen.getByLabelText('Cancel reply'));
    expect(screen.queryByText('Replying to yourself')).toBeNull();
    await fireEvent(screen.getByLabelText('Message'), 'changeText', 'never mind');
    await fireEvent.press(screen.getByLabelText('Send message'));
    expect(mockSend).toHaveBeenCalledWith(account, 'g1', 'never mind', [], undefined);
  });

  it('shows the quote above a reply, and says when the quoted message is gone', async () => {
    mockConv = conversation([
      message(1, 'bo', 'Dinner at 8?'),
      message(2, 'me', '8 works', { replyTo: { messageId: 'm1', available: true, senderUser: 'bo', text: 'Dinner at 8?' } }),
      message(3, 'bo', 'what was that?', { replyTo: { messageId: 'gone', available: false } }),
    ]);
    await render(<ChatScreen />);
    expect(screen.getByLabelText('Reply to Bo: Dinner at 8?')).toBeTruthy();
    expect(screen.getByText('Message unavailable')).toBeTruthy();
  });

  it('there’s no Reply once I’ve left the chat', async () => {
    mockConv = { ...conversation([message(1, 'bo', 'hi')]), active: false };
    mockSwipes.length = 0;
    await render(<ChatScreen />);
    await fireEvent.press(screen.getByLabelText('Message options'));
    expect(mockAlert.mock.calls[0][2].map((b: Btn) => b.text)).not.toContain('Reply');
    expect(mockSwipes.every((s) => !s.enabled)).toBe(true);
  });

  it('swiping a message to the right replies to it', async () => {
    mockConv = conversation([message(1, 'bo', 'Dinner at 8?'), message(2, 'bo', 'Or 9')]);
    mockSwipes.length = 0;
    await render(<ChatScreen />);
    const swipes = mockSwipes.slice(-2);
    expect(swipes.every((s) => s.enabled)).toBe(true);
    // The list is newest first: [0] is "Or 9".
    await act(async () => swipes[0].onReply());
    expect(await screen.findByText('Replying to Bo')).toBeTruthy();
    expect(screen.getAllByText('Or 9')).toHaveLength(2);
  });

  it('shows their photo beside the last message of each of their runs, opening their profile', async () => {
    mockConv = conversation([message(1, 'bo', 'Dinner at 8?'), message(2, 'bo', 'Or 9'), message(3, 'me', '8'), message(4, 'bo', 'ok')]);
    await render(<ChatScreen />);
    expect(screen.getAllByLabelText('Bo’s profile')).toHaveLength(2);
    await fireEvent.press(screen.getAllByLabelText('Bo’s profile')[0]);
    expect(jest.requireMock('expo-router').router.push).toHaveBeenCalledWith({ pathname: '/friend/[id]', params: { id: 'bo' } });
  });

  it('every message shows the time it was sent, as WhatsApp does, and says when it was edited', async () => {
    mockConv = conversation([
      message(1, 'bo', 'Dinner at 8?'),
      message(2, 'bo', 'Or 9', { editedAtMs: 1 }),
      message(3, 'me', '8'),
      message(4, 'me', '', { media: [{ type: 'audio', url: 'u', durationMs: 3000 } as never] }),
    ]);
    await render(<ChatScreen />);
    for (const seq of [1, 3, 4]) {
      expect(screen.getAllByText(clockTime(mockConv.messages[seq - 1].createdAtMs))).toHaveLength(1);
    }
    expect(screen.getByText(`Edited ${clockTime(mockConv.messages[1].createdAtMs)}`)).toBeTruthy();
  });

  it('pasted photos wait above the message box, and go with what I type in one message', async () => {
    mockConv = conversation([message(1, 'bo', 'Send me the screenshots')]);
    await render(<ChatScreen />);
    const shot = (n: number) => ({ uri: `file:///cache/pasted-${n}.png`, type: 'image', width: 1170, height: 2532, mimeType: 'image/png' });
    await act(async () => mockPaste!([shot(1)]));
    await act(async () => mockPaste!([shot(2)]));
    // Nothing is sent yet: they wait, and the box asks for words to go with them.
    expect(mockSend).not.toHaveBeenCalled();
    expect(mockAlert).not.toHaveBeenCalled();
    expect(screen.getByLabelText('Remove photo 1')).toBeTruthy();
    expect(screen.getByLabelText('Remove photo 2')).toBeTruthy();
    expect(screen.getByPlaceholderText('Add a message')).toBeTruthy();
    await fireEvent(screen.getByLabelText('Message'), 'changeText', 'here they are');
    await fireEvent.press(screen.getByLabelText('Send message'));
    expect(jest.requireMock('@/lib/media').prepare).toHaveBeenCalledTimes(2);
    expect(mockSend).toHaveBeenCalledWith(account, 'g1', 'here they are', ['uploaded', 'uploaded'], undefined);
    expect(screen.queryByLabelText('Remove photo 1')).toBeNull();
  });

  it('photos can go on their own, and one can be taken out before sending', async () => {
    mockConv = conversation([message(1, 'bo', 'hi')]);
    await render(<ChatScreen />);
    const a = { uri: 'file:///cache/a.png', type: 'image', width: 10, height: 10 };
    const b = { uri: 'file:///cache/b.png', type: 'image', width: 10, height: 10 };
    await act(async () => mockPaste!([a, b]));
    await fireEvent.press(screen.getByLabelText('Remove photo 1'));
    expect(jest.requireMock('@/lib/media').discardPicked).toHaveBeenCalledWith([a]);
    expect(screen.queryByLabelText('Remove photo 2')).toBeNull();
    await fireEvent.press(screen.getByLabelText('Send message'));
    expect(mockSend).toHaveBeenCalledWith(account, 'g1', '', ['uploaded'], undefined);
  });

  it('up to four photos wait; more are let go with a note', async () => {
    mockConv = conversation([message(1, 'bo', 'hi')]);
    await render(<ChatScreen />);
    const shot = (n: number) => ({ uri: `file:///cache/${n}.png`, type: 'image', width: 10, height: 10 });
    await act(async () => mockPaste!([shot(1), shot(2), shot(3), shot(4), shot(5)]));
    expect(screen.getByLabelText('Remove photo 4')).toBeTruthy();
    expect(jest.requireMock('@/lib/media').discardPicked).toHaveBeenCalledWith([shot(5)]);
    expect(mockToast).toHaveBeenCalledWith('A message can have up to 4 photos, or one video.');
  });

  it('the message follows the finger to the reply point, then slows and stops; only to the right', () => {
    expect(swipeOffset(-40)).toBe(0);
    expect(swipeOffset(30)).toBe(30);
    expect(swipeOffset(SWIPE_REPLY)).toBe(SWIPE_REPLY);
    expect(swipeOffset(SWIPE_REPLY + 30)).toBe(SWIPE_REPLY + 10);
    expect(swipeOffset(500)).toBe(SWIPE_MAX);
    expect(swipeReplies(SWIPE_REPLY - 1)).toBe(false);
    expect(swipeReplies(SWIPE_REPLY)).toBe(true);
  });
});
