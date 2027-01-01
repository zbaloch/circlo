import { createRef } from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import type { TextInputInstance } from 'react-native';

import { ChatScreen } from '@/app/chat/[id]';
import { EditPostSheet } from '@/components/edit-post-sheet';
import { PostCard, PostDetail } from '@/components/post-card';
import { usePostActions } from '@/components/post-actions';
import { ReplyBox } from '@/components/reply-box';
import type { ChatMessage, Conversation } from '@/lib/messaging';
import type { FeedPost } from '@/lib/posts';

type Btn = { text: string; onPress?: () => void };

jest.mock('expo-router', () => ({
  router: { push: jest.fn(), replace: jest.fn(), back: jest.fn() },
  useLocalSearchParams: () => ({ id: 'g1' }),
  useNavigation: () => ({ setOptions: jest.fn() }),
  useFocusEffect: jest.fn(),
  Redirect: () => null,
}));
jest.mock('@/api/client', () => ({}));
const mockSetString = jest.fn(async (_text: string) => true);
jest.mock('expo-clipboard', () => ({ setStringAsync: (t: string) => mockSetString(t) }));
jest.mock('expo-image-picker', () => ({}));
jest.mock('@/components/post-media', () => ({ MediaGrid: () => null }));
jest.mock('@/components/chat-title', () => ({ ChatTitle: () => null }));
jest.mock('@/components/keyboard-spacer', () => ({ KeyboardSpacer: () => null }));
jest.mock('@/components/paste-image', () => ({ PasteImageButton: () => null, PasteListener: () => null }));
jest.mock('@/components/swipe-to-reply', () => ({ SwipeToReply: ({ children }: { children: React.ReactNode }) => children }));
jest.mock('@/components/ui/dialog-host', () => ({ DialogHost: () => null }));
jest.mock('react-native-reanimated', () => ({
  __esModule: true,
  default: { View: jest.requireActual('react-native').View },
  useSharedValue: (v: number) => ({ value: v }),
  useAnimatedStyle: () => ({}),
  withTiming: (v: number) => v,
}));
const mockAlert = jest.fn();
jest.mock('@/lib/dialog', () => ({
  ...jest.requireActual('@/lib/dialog'),
  showAlert: (t: string, m?: string, b?: Btn[]) => mockAlert(t, m, b),
  dialogOpen: () => false,
  dismissDialog: jest.fn(),
}));
const account = { userId: 'me', handle: 'me' };
jest.mock('@/lib/session', () => ({ useSession: () => ({ status: 'signedIn', account }) }));
jest.mock('@/lib/me', () => ({ useMe: () => null, getMyName: () => 'Me' }));
jest.mock('@/lib/live', () => ({ onLiveChange: () => () => {} }));
jest.mock('@/lib/blocks', () => ({
  blockUser: jest.fn(),
  refreshBlocked: jest.fn(async () => {}),
  useBlocked: () => new Set<string>(),
  visibleMessages: (m: unknown[]) => m,
}));

const mockSend = jest.fn(async () => {});
const mockEditMessage = jest.fn(async () => {});
const mockDeleteForMe = jest.fn(async () => {});
let mockConv: Conversation;
jest.mock('@/lib/messaging', () => ({
  ...jest.requireActual('@/lib/messaging'),
  useConversations: () => [mockConv],
  syncMessaging: jest.fn(async () => {}),
  markRead: jest.fn(),
  sendMessage: (...args: unknown[]) => mockSend(...(args as [])),
  editMessage: (...args: unknown[]) => mockEditMessage(...(args as [])),
  deleteForMe: (...args: unknown[]) => mockDeleteForMe(...(args as [])),
}));
const mockEditPost = jest.fn();
jest.mock('@/lib/posts', () => ({
  ...jest.requireActual('@/lib/posts'),
  editPost: (...args: unknown[]) => mockEditPost(...args),
}));

const message = (seq: number, senderUser: string, text: string, extra: Partial<ChatMessage> = {}): ChatMessage => ({
  seq,
  messageId: `m${seq}`,
  senderUser,
  text,
  media: [],
  createdAtMs: Date.UTC(2026, 11, 8, 9, seq),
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

const post: FeedPost = {
  postId: 'p1',
  authorId: 'me',
  authorName: 'Me',
  authorHandle: 'me',
  createdAtMs: Date.parse('2026-12-08T09:00:00Z'),
  text: 'helo everyone',
  media: [],
  mine: true,
  replyCount: 0,
  likeCount: 0,
  likedByMe: false,
};

// Owner 2026-12-08: "Users should be able to update their posts including chat messages".
describe('editing what I wrote, on screen', () => {
  beforeEach(() => jest.clearAllMocks());

  it('Edit post starts from its words and saves the new ones', async () => {
    const saved = jest.fn();
    mockEditPost.mockResolvedValue({ ...post, text: 'hello everyone', editedAtMs: 1 });
    await render(<EditPostSheet account={account as never} post={post} onClose={() => {}} onSaved={saved} />);
    expect(screen.getByLabelText('Post text').props.value).toBe('helo everyone');
    // Nothing changed yet: nothing to save.
    expect(screen.getByRole('button', { name: 'Save' }).props.accessibilityState.disabled).toBe(true);
    await fireEvent(screen.getByLabelText('Post text'), 'changeText', 'hello everyone');
    await fireEvent.press(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(saved).toHaveBeenCalledWith({ ...post, text: 'hello everyone', editedAtMs: 1 }));
    expect(mockEditPost).toHaveBeenCalledWith(account, post, 'hello everyone');
  });

  it('a post without photos can’t be left empty', async () => {
    await render(<EditPostSheet account={account as never} post={post} onClose={() => {}} onSaved={() => {}} />);
    await fireEvent(screen.getByLabelText('Post text'), 'changeText', '  ');
    expect(screen.getByRole('button', { name: 'Save' }).props.accessibilityState.disabled).toBe(true);
  });

  it('an edited post says so beside its date, in the timeline and in the thread', async () => {
    await render(<PostCard post={{ ...post, editedAtMs: 5 }} name="Me" handle="me" />);
    expect(screen.getByText('· Edited')).toBeTruthy();
    await render(<PostDetail post={{ ...post, editedAtMs: 5 }} name="Me" handle="me" />);
    expect(screen.getByText('· Edited')).toBeTruthy();
    await render(<PostCard post={post} name="Me" handle="me" />);
    expect(screen.queryByText('· Edited')).toBeNull();
  });

  it('the reply box, editing my reply, says so and saves instead of replying', async () => {
    const stop = jest.fn();
    await render(
      <ReplyBox
        me={{ userId: 'me', name: 'Me' }}
        text="pizza"
        onChangeText={() => {}}
        answering={null}
        onStopAnswering={() => {}}
        editing
        onStopEditing={stop}
        sending={false}
        onSend={() => {}}
        inputRef={createRef<TextInputInstance>()}
      />,
    );
    expect(screen.getByText('Editing your reply')).toBeTruthy();
    expect(screen.getByText('Save')).toBeTruthy();
    await fireEvent.press(screen.getByLabelText('Stop editing'));
    expect(stop).toHaveBeenCalled();
  });

  it('Edit on my chat message puts its words in the box, and saving changes it instead of sending', async () => {
    mockConv = conversation([message(1, 'me', 'see you at 7'), message(2, 'bo', 'ok')]);
    await render(<ChatScreen />);
    await fireEvent(screen.getByLabelText('Message'), 'changeText', 'half written');
    await fireEvent.press(screen.getAllByLabelText('Message options').at(-1)!);
    const buttons: Btn[] = mockAlert.mock.calls.at(-1)[2];
    const edit = buttons.find((b) => b.text === 'Edit');
    expect(edit).toBeTruthy();
    await act(async () => edit!.onPress!());
    expect(screen.getByText('Editing message')).toBeTruthy();
    expect(screen.getByLabelText('Message').props.value).toBe('see you at 7');

    await fireEvent(screen.getByLabelText('Message'), 'changeText', 'see you at 8');
    await fireEvent.press(screen.getByLabelText('Save message'));
    expect(mockEditMessage).toHaveBeenCalledWith(account, 'g1', mockConv.messages[0], 'see you at 8');
    expect(mockSend).not.toHaveBeenCalled();
    // What I was writing before comes back.
    await waitFor(() => expect(screen.getByLabelText('Message').props.value).toBe('half written'));
    expect(screen.queryByText('Editing message')).toBeNull();
  });

  it('someone else’s message, a voice message and a call can’t be edited; an edited one says so', async () => {
    mockConv = conversation([
      message(1, 'bo', 'hi', { editedAtMs: 9 }),
      message(2, 'me', '', { media: [{ type: 'audio' } as never] }),
    ]);
    await render(<ChatScreen />);
    expect(screen.getByText(/Edited/)).toBeTruthy();
    for (const b of screen.getAllByLabelText('Message options')) {
      await fireEvent.press(b);
      expect((mockAlert.mock.calls.at(-1)[2] as Btn[]).map((x) => x.text)).not.toContain('Edit');
    }
  });
});

// Owner 2027-01-01: "in the app there is no way to select text and copy it".
describe('copying text', () => {
  beforeEach(() => jest.clearAllMocks());

  it('a message’s menu copies its words, mine or theirs; a voice message has none to copy', async () => {
    mockConv = conversation([
      message(1, 'bo', 'The door code\nis by the bell'),
      message(2, 'me', 'thanks'),
      message(3, 'me', '', { media: [{ type: 'audio' } as never] }),
    ]);
    await render(<ChatScreen />);
    // Newest first.
    const [voice, mine, theirs] = screen.getAllByLabelText('Message options');
    const menuOf = async (b: typeof voice) => {
      await fireEvent.press(b);
      return mockAlert.mock.calls.at(-1)[2] as Btn[];
    };
    expect((await menuOf(voice)).map((b) => b.text)).not.toContain('Copy text');
    expect((await menuOf(mine)).map((b) => b.text)).toContain('Copy text');
    const copy = (await menuOf(theirs)).find((b) => b.text === 'Copy text')!;
    await act(async () => copy.onPress!());
    expect(mockSetString).toHaveBeenCalledWith('The door code\nis by the bell');
  });

  it('a post’s menu copies its words; a photo alone has none', async () => {
    const Menu = ({ p }: { p: FeedPost }) => {
      const { cardProps } = usePostActions(account as never, null);
      return <PostCard post={p} {...cardProps(p)} />;
    };
    await render(<Menu p={{ ...post, mine: false, authorId: 'bo' }} />);
    await fireEvent.press(screen.getByLabelText('More options'));
    const buttons: Btn[] = mockAlert.mock.calls.at(-1)[2];
    expect(buttons.map((b) => b.text)).toEqual(['Copy text', 'Report post', 'Cancel']);
    await act(async () => buttons[0].onPress!());
    expect(mockSetString).toHaveBeenCalledWith('helo everyone');

    await render(<Menu p={{ ...post, text: '' }} />);
    await fireEvent.press(screen.getByLabelText('More options'));
    expect((mockAlert.mock.calls.at(-1)[2] as Btn[]).map((b) => b.text)).not.toContain('Copy text');
  });

  it('an opened post’s words can be selected; in a list a tap still opens the post', async () => {
    await render(<PostDetail post={post} name="Me" />);
    expect(screen.getByText('helo everyone').props.selectable).toBe(true);
    await render(<PostCard post={post} name="Me" />);
    expect(screen.getByText('helo everyone').props.selectable).toBeFalsy();
  });
});

// Owner 2026-12-11: "Hide here" lasted only while the chat was open; "Delete for me" stays, on every device.
describe('deleting a message for me', () => {
  const menu = async (index: number) => {
    await fireEvent.press(screen.getAllByLabelText('Message options')[index]);
    return mockAlert.mock.calls.at(-1)[2] as Btn[];
  };

  it('someone else’s message: Delete for me, and no Hide here', async () => {
    mockConv = conversation([message(1, 'me', 'hi'), message(2, 'bo', 'something rude')]);
    await render(<ChatScreen />);
    // Newest first, as the inverted list draws them.
    const buttons = await menu(0);
    expect(buttons.map((b) => b.text)).not.toContain('Hide here');
    expect(buttons.map((b) => b.text)).not.toContain('Delete for everyone');
    await act(async () => buttons.find((b) => b.text === 'Delete for me')!.onPress!());
    expect(mockDeleteForMe).toHaveBeenCalledWith('g1', mockConv.messages[1]);
  });

  it('my own message: Delete for me or for everyone', async () => {
    mockConv = conversation([message(1, 'me', 'hi')]);
    await render(<ChatScreen />);
    const texts = (await menu(0)).map((b) => b.text);
    expect(texts).toEqual(expect.arrayContaining(['Delete for me', 'Delete for everyone']));
  });
});
