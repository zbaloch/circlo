import { fireEvent, render, screen } from '@testing-library/react-native';
import { useSyncExternalStore, type ReactElement } from 'react';

import { MessagesScreen } from '@/app/(drawer)/(tabs)/messages';
import { ChatScreen } from '@/app/chat/[id]';
import type { Conversation } from '@/lib/messaging';

// Owner 2026-12-03: delete a chat in one go, not message by message. A 1:1 chat is deleted for me only; in a group I
// can clear it for me or leave, and its owner can delete it for everyone and is the only one who removes people.
type Btn = { text: string; style?: string; onPress?: () => void };

let mockHeaderRight: (() => ReactElement | null) | undefined;
const mockHeaderListeners = new Set<() => void>();
// One navigation object, as the real hook gives, so the screen sets its header once per change.
const mockNavigation = {
  setOptions: (o: { headerRight?: () => ReactElement | null }) => {
    mockHeaderRight = o.headerRight;
    mockHeaderListeners.forEach((l) => l());
  },
};
const mockBack = jest.fn();
jest.mock('expo-router', () => ({
  router: { push: jest.fn(), replace: jest.fn(), back: () => mockBack() },
  useLocalSearchParams: () => ({ id: mockOpen }),
  useNavigation: () => mockNavigation,
  useFocusEffect: jest.fn(),
  Redirect: () => null,
}));
let mockOpen = 'one';
jest.mock('@/api/client', () => ({}));
jest.mock('expo-image-picker', () => ({}));
jest.mock('@/components/post-media', () => ({ MediaGrid: () => null }));
jest.mock('@/components/chat-title', () => ({ ChatTitle: () => null }));
jest.mock('@/components/keyboard-spacer', () => ({ KeyboardSpacer: () => null }));
jest.mock('@/components/paste-image', () => ({ PasteImageButton: () => null, PasteListener: () => null }));
jest.mock('@/lib/toast', () => ({ showToast: jest.fn() }));
jest.mock('@/components/swipe-to-reply', () => ({ SwipeToReply: ({ children }: { children: React.ReactNode }) => children }));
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
jest.mock('@/lib/use-now', () => ({ useNow: () => Date.parse('2026-12-03T12:00:00Z') }));
jest.mock('@/lib/blocks', () => ({
  blockUser: jest.fn(),
  refreshBlocked: jest.fn(async () => {}),
  useBlocked: () => new Set<string>(),
  visibleMessages: (m: unknown[]) => m,
  visibleConversations: (c: unknown[]) => c,
}));

let mockConvs: Conversation[] = [];
const mockDeleteChat = jest.fn(async (_id: string) => {});
const mockClearChat = jest.fn(async (_id: string) => {});
const mockRemove = jest.fn(async (..._a: unknown[]) => {});
jest.mock('@/lib/messaging', () => ({
  ...jest.requireActual('@/lib/messaging'),
  useConversations: () => mockConvs,
  syncMessaging: jest.fn(async () => {}),
  markRead: jest.fn(),
  deleteChat: (id: string) => mockDeleteChat(id),
  clearChat: (id: string) => mockClearChat(id),
  removePerson: (...a: unknown[]) => mockRemove(...a),
}));

const conv = (groupId: string, members: string[], extra: Partial<Conversation> = {}): Conversation => ({
  groupId,
  name: null,
  members,
  people: Object.fromEntries(members.map((m) => [m, { name: m[0].toUpperCase() + m.slice(1), handle: m }])),
  readSeq: 0,
  loaded: true,
  hasOlder: false,
  unread: 0,
  messages: [],
  active: true,
  updatedAtMs: 0,
  ownerId: 'me',
  ...extra,
});

const one = conv('one', ['bilal'], { ownerId: 'bilal' });
const theirTrip = conv('trip', ['bilal', 'imran'], { name: 'Trip', ownerId: 'bilal' });
const myTrip = conv('mine', ['bilal', 'imran'], { name: 'Family', ownerId: 'me' });

const sheet = () => ['People', 'Delete chat', 'Clear chat', 'Leave group', 'Delete group'].filter((l) => screen.queryByText(l));
/** Presses the confirming button of the last alert. */
const confirm = (text: string) => {
  const buttons = mockAlert.mock.calls.at(-1)![2] as Btn[];
  buttons.find((b) => b.text === text)!.onPress!();
};

beforeEach(() => {
  jest.clearAllMocks();
  mockConvs = [one, theirTrip, myTrip];
});

describe('the inbox: long-press a chat', () => {
  it('a 1:1 chat: Delete chat, for me only, said so before it goes', async () => {
    await render(<MessagesScreen />);
    await fireEvent(screen.getByText('Bilal'), 'longPress');
    expect(sheet()).toEqual(['Delete chat']);
    await fireEvent.press(screen.getByText('Delete chat'));
    expect(mockAlert).toHaveBeenLastCalledWith('Delete this chat?', 'Its messages are deleted for you. Bilal still has them.', expect.anything());
    confirm('Delete');
    expect(mockDeleteChat).toHaveBeenCalledWith('one');
  });

  it('someone else’s group: clear it for me, or leave; no deleting it for everyone', async () => {
    await render(<MessagesScreen />);
    await fireEvent(screen.getByText('Trip'), 'longPress');
    expect(sheet()).toEqual(['Clear chat', 'Leave group']);
    await fireEvent.press(screen.getByText('Clear chat'));
    expect(mockAlert.mock.calls.at(-1)![0]).toBe('Clear this chat?');
    confirm('Clear');
    expect(mockClearChat).toHaveBeenCalledWith('trip');
  });

  it('my group: delete it for everyone, after saying what that means', async () => {
    await render(<MessagesScreen />);
    await fireEvent(screen.getByText('Family'), 'longPress');
    expect(sheet()).toEqual(['Clear chat', 'Leave group', 'Delete group']);
    await fireEvent.press(screen.getByText('Delete group'));
    expect(mockAlert).toHaveBeenLastCalledWith(
      'Delete Family for everyone?',
      'All its messages, photos and voice messages are deleted for everyone in it, and it leaves their inboxes.',
      expect.anything(),
    );
    confirm('Delete for everyone');
    expect(mockDeleteChat).toHaveBeenCalledWith('mine');
  });
});

/** The chat with its header's buttons beside it, as the stack would draw them. */
function WithHeader() {
  const right = useSyncExternalStore(
    (onChange) => {
      mockHeaderListeners.add(onChange);
      return () => mockHeaderListeners.delete(onChange);
    },
    () => mockHeaderRight,
  );
  return (
    <>
      <ChatScreen />
      {right?.() ?? null}
    </>
  );
}

describe('in a chat: the ⋯ menu and who’s in it', () => {
  const more = () => fireEvent.press(screen.getByRole('button', { name: 'More' }));

  it('a 1:1 chat: Delete chat, then back to the inbox', async () => {
    mockOpen = 'one';
    await render(<WithHeader />);
    await more();
    expect(sheet()).toEqual(['Delete chat']);
    await fireEvent.press(screen.getByText('Delete chat'));
    confirm('Delete');
    await Promise.resolve();
    expect(mockDeleteChat).toHaveBeenCalledWith('one');
    expect(mockBack).toHaveBeenCalled();
  });

  it('someone else’s group: People shows who owns it, and no Remove buttons', async () => {
    mockOpen = 'trip';
    await render(<WithHeader />);
    await more();
    expect(sheet()).toEqual(['People', 'Clear chat', 'Leave group']);
    await fireEvent.press(screen.getByText('People'));
    expect(screen.getByText('Owner')).toBeTruthy();
    expect(screen.queryByText('Remove')).toBeNull();
  });

  it('my group: I can remove people', async () => {
    mockOpen = 'mine';
    await render(<WithHeader />);
    await more();
    expect(sheet()).toEqual(['People', 'Clear chat', 'Leave group', 'Delete group']);
    await fireEvent.press(screen.getByText('People'));
    expect(screen.getAllByText('Remove')).toHaveLength(2);
  });
});
