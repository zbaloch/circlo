import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { useLayoutEffect, useState } from 'react';

import CircleScreen from '@/app/circle/[n]';
import { ChatScreen } from '@/app/chat/[id]';
import { STARTER_CIRCLES, type AddressBook } from '@/lib/addressbook';
import type { Conversation } from '@/lib/messaging';

// Owner 2026-12-02: "groups where people from the same circle can be added" (chose: groups only within one circle).
// The owner opens it from the circle's screen; its people follow the circle, nobody is added by hand, and only the
// owner takes people out. The circle's name is never shown in the chat.

let mockN = '1';
const mockPush = jest.fn();
// The chat's header (its People button) as the screen set it, and a way to redraw it.
let mockHeader: (() => React.ReactElement | null) | undefined;
let mockHeaderChanged: (() => void) | undefined;
const mockNavigation = {
  setOptions: (o: { headerRight?: () => React.ReactElement | null }) => {
    if (o.headerRight) {
      mockHeader = o.headerRight;
      mockHeaderChanged?.();
    }
  },
};
jest.mock('expo-router', () => ({
  router: { push: (p: unknown) => mockPush(p), back: jest.fn(), canGoBack: () => true, replace: jest.fn() },
  useLocalSearchParams: () => ({ n: mockN, id: 'g1' }),
  // One navigation object, as the real hook gives, so the screen's header effect runs only when it changes.
  useNavigation: () => mockNavigation,
  useFocusEffect: (fn: () => void) => jest.requireActual('react').useEffect(fn, [fn]),
  Redirect: () => null,
}));
const account = { userId: 'me', handle: 'me' };
jest.mock('@/lib/session', () => ({ useSession: () => ({ status: 'signedIn', account }) }));
jest.mock('@/api/client', () => ({}));
const mockBook: AddressBook = {
  circleDefs: [...STARTER_CIRCLES],
  contacts: { m: { status: 'accepted', displayName: 'Mum', handle: 'mum', bio: '', avatarUrl: null, circles: [1] } },
};
jest.mock('@/lib/addressbook', () => ({ ...jest.requireActual('@/lib/addressbook'), loadAddressBook: async () => mockBook }));
type Btn = { text: string; style?: string; onPress?: () => void };
const mockAlert = jest.fn<void, [string, string | undefined, Btn[] | undefined]>();
jest.mock('@/lib/dialog', () => ({
  ...jest.requireActual('@/lib/dialog'),
  showAlert: (t: string, m?: string, b?: Btn[]) => mockAlert(t, m, b),
  dialogOpen: () => false,
  dismissDialog: jest.fn(),
}));
jest.mock('@/lib/toast', () => ({ showToast: jest.fn() }));

// The chat screen's own parts that need native code.
jest.mock('expo-image-picker', () => ({}));
jest.mock('@/components/post-media', () => ({ MediaGrid: () => null }));
jest.mock('@/components/chat-title', () => ({ ChatTitle: () => null }));
jest.mock('@/components/keyboard-spacer', () => ({ KeyboardSpacer: () => null }));
jest.mock('@/components/paste-image', () => ({ PasteImageButton: () => null, PasteListener: () => null }));
jest.mock('@/components/swipe-to-reply', () => ({ SwipeToReply: ({ children }: { children: React.ReactNode }) => children }));
jest.mock('@/components/ui/dialog-host', () => ({ DialogHost: () => null }));
jest.mock('@/lib/me', () => ({ useMe: () => null }));
jest.mock('@/lib/live', () => ({ onLiveChange: () => () => {} }));
jest.mock('@/lib/blocks', () => ({
  blockUser: jest.fn(),
  refreshBlocked: jest.fn(async () => {}),
  useBlocked: () => new Set<string>(),
  visibleMessages: (m: unknown[]) => m,
}));
const mockStart = jest.fn(async (..._a: unknown[]) => 'g1');
let mockConv: Conversation;
jest.mock('@/lib/messaging', () => ({
  ...jest.requireActual('@/lib/messaging'),
  startCircleGroup: (...a: unknown[]) => mockStart(...a),
  useConversations: () => [mockConv],
  syncMessaging: jest.fn(async () => {}),
  markRead: jest.fn(),
}));

const group = (over: Partial<Conversation>): Conversation => ({
  groupId: 'g1',
  name: 'Sunday lunch',
  members: ['m', 'd'],
  people: { m: { name: 'Mum', handle: 'mum' }, d: { name: 'Dad', handle: 'dad' } },
  readSeq: 0,
  unread: 0,
  messages: [],
  loaded: true,
  hasOlder: false,
  active: true,
  updatedAtMs: 0,
  circleGroup: true,
  ...over,
});

/** The chat screen with its header drawn beside it, in one tree. */
function ChatWithHeader() {
  const [, redraw] = useState(0);
  // Layout effects run before the screen's own effect sets its header, so the first header redraws this too.
  useLayoutEffect(() => {
    mockHeaderChanged = () => redraw((n) => n + 1);
    return () => {
      mockHeaderChanged = undefined;
    };
  }, []);
  return (
    <>
      <ChatScreen />
      {mockHeader ? mockHeader() : null}
    </>
  );
}

/** Opens the chat's People sheet from its header. */
async function openPeople() {
  const chat = await render(<ChatWithHeader />);
  await fireEvent.press(await chat.findByLabelText('People in this chat'));
  return chat;
}

function press(text: string) {
  const buttons = mockAlert.mock.calls.at(-1)?.[2] ?? [];
  return act(async () => buttons.find((b) => b.text === text)?.onPress?.());
}

describe('circle groups', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockN = '1';
  });

  it('the owner opens one from the circle’s screen, told what it means first', async () => {
    await render(<CircleScreen />);
    await fireEvent.press(await screen.findByRole('button', { name: 'Group chat with this circle' }));
    const [title, message] = mockAlert.mock.calls.at(-1)!;
    expect(title).toBe('Group chat with Family');
    expect(message).toMatch(/join and leave as you change who’s in Family.*never the circle’s name/);
    await press('Open group');
    expect(mockStart).toHaveBeenCalledWith(account, 1);
    expect(mockPush).toHaveBeenCalledWith({ pathname: '/chat/[id]', params: { id: 'g1' } });
  });

  it('a circle with nobody in it has no group to open', async () => {
    mockN = '3';
    await render(<CircleScreen />);
    await screen.findByText(/In this circle/);
    expect(screen.queryByRole('button', { name: 'Group chat with this circle' })).toBeNull();
  });

  it('in someone else’s circle group I can’t add or take people out, and leaving is for good', async () => {
    mockConv = group({ circleId: null });
    const chat = await openPeople();
    expect(chat.getByText('Its owner decides who’s in this group.')).toBeTruthy();
    expect(chat.queryByText('Add people')).toBeNull();
    expect(chat.queryByText('Remove')).toBeNull();
    await fireEvent.press(chat.getByText('Leave chat'));
    expect(mockAlert.mock.calls.at(-1)![1]).toMatch(/you won’t be added back/);
  });

  it('in my own I take people out, but nobody is added by hand', async () => {
    mockConv = group({ circleId: 1 });
    const chat = await openPeople();
    expect(chat.getByText('People join and leave as you change who’s in the circle.')).toBeTruthy();
    expect(chat.getAllByText('Remove')).toHaveLength(2);
    expect(chat.queryByText('Add people')).toBeNull();
    // Never the circle's name.
    expect(chat.queryByText(/Family/)).toBeNull();
  });
});
