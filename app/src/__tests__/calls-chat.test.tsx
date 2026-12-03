import { fireEvent, render, screen } from '@testing-library/react-native';

import { ChatScreen } from '@/app/chat/[id]';
import type { ChatMessage, Conversation } from '@/lib/messaging';

type Btn = { text: string; onPress?: () => void };

let mockHeader: (() => React.ReactElement | null) | undefined;
const mockPush = jest.fn();
const mockBack = jest.fn();
jest.mock('expo-router', () => ({
  router: { push: (p: unknown) => mockPush(p), replace: jest.fn(), back: () => mockBack(), canGoBack: () => true },
  useLocalSearchParams: () => ({ id: 'g1' }),
  useNavigation: () => ({ setOptions: (o: { headerRight?: () => React.ReactElement | null }) => (mockHeader = o.headerRight) }),
  useFocusEffect: jest.fn(),
  Redirect: () => null,
}));
let mockPermission = { granted: false, status: 'undetermined', canAskAgain: true };
const mockRequest = jest.fn(async () => ({ granted: true, status: 'granted', canAskAgain: true }));
jest.mock('expo-audio', () => ({
  getRecordingPermissionsAsync: async () => mockPermission,
  requestRecordingPermissionsAsync: () => mockRequest(),
  createAudioPlayer: () => {
    throw new Error('not in this test');
  },
  setAudioModeAsync: async () => {},
}));
jest.mock('@/api/client', () => ({}));
jest.mock('expo-image-picker', () => ({}));
jest.mock('@/components/post-media', () => ({ MediaGrid: () => null }));
jest.mock('@/components/chat-title', () => ({ ChatTitle: () => null }));
jest.mock('@/components/keyboard-spacer', () => ({ KeyboardSpacer: () => null }));
jest.mock('@/components/paste-image', () => ({ PasteImageButton: () => null, PasteListener: () => null }));
jest.mock('@/lib/toast', () => ({ showToast: jest.fn() }));
const mockUploadVoice = jest.fn(async (_uri: string, durationMs: number) => ({ type: 'audio', objectKey: 'k1', durationMs }));
jest.mock('@/lib/media', () => ({
  ...jest.requireActual('@/lib/media'),
  discardPicked: jest.fn(),
  uploadVoice: (uri: string, ms: number) => mockUploadVoice(uri, ms),
}));
jest.mock('@/components/voice-recorder', () => ({ VoiceRecorderBar: () => null }));
const mockVoiceBubbles: { messageId: string; url: string; durationMs: number }[] = [];
jest.mock('@/components/voice-message', () => ({
  VoiceMessage: (props: { messageId: string; url: string; durationMs: number }) => {
    mockVoiceBubbles.push(props);
    return null;
  },
}));
jest.mock('@/lib/voice-player', () => ({ stopVoice: jest.fn() }));
const mockStartCall = jest.fn(async () => null);
const mockStartGroupCall = jest.fn(async () => null);
let mockChatCall: unknown = null;
jest.mock('@/lib/calls', () => ({
  ...jest.requireActual('@/lib/calls'),
  useCallsEnabled: () => true,
  startCall: (...a: unknown[]) => mockStartCall(...(a as [])),
  startGroupCall: (...a: unknown[]) => mockStartGroupCall(...(a as [])),
  useChatCall: () => mockChatCall,
}));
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
  createdAtMs: Date.UTC(2026, 11, 1, 9, seq),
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

describe('calling from a chat', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockHeader = undefined;
    mockChatCall = null;
  });
  const group = (messages: ChatMessage[]): Conversation => ({
    ...conversation(messages),
    name: 'Lunch',
    members: ['bo', 'cy'],
    people: { bo: { name: 'Bo', handle: 'bo' }, cy: { name: 'Cy', handle: 'cy' } },
  });

  it('a 1:1 chat has voice and video call in its header, in place of the people icon', async () => {
    mockConv = conversation([message(1, 'bo', 'Hi')]);
    await render(<ChatScreen />);
    const header = await render(mockHeader!()!);
    expect(header.queryByLabelText('People in this chat')).toBeNull();
    await fireEvent.press(header.getByLabelText('Voice call'));
    expect(mockStartCall).toHaveBeenCalledWith('g1', expect.objectContaining({ userId: 'bo', name: 'Bo' }), false);
    await fireEvent.press(header.getByLabelText('Video call'));
    expect(mockStartCall).toHaveBeenLastCalledWith('g1', expect.objectContaining({ userId: 'bo' }), true);
  });

  // Owner 2026-12-03: unfriending or blocking closes a 1:1 chat: no calls, and the composer says why.
  it('a closed chat has no calls and says we are no longer connected instead of a composer', async () => {
    mockConv = { ...conversation([message(1, 'bo', 'Hi')]), closed: true };
    await render(<ChatScreen />);
    expect(screen.getByText('Hi')).toBeTruthy();
    expect(screen.queryByLabelText('Message')).toBeNull();
    expect(screen.getByText(/no longer connected/)).toBeTruthy();
    const header = await render(mockHeader!()!);
    expect(header.queryByLabelText('Voice call')).toBeNull();
    expect(header.queryByLabelText('Video call')).toBeNull();
    // Deleting it (for me) is still there.
    expect(header.getByLabelText('More')).toBeTruthy();
  });

  // Owner 2026-12-02: "group calls can be made too".
  // Owner 2026-12-03: the people icon became ⋯ (People, and clearing, leaving or deleting the chat).
  it('a group chat has a group call in its header, beside ⋯', async () => {
    mockConv = group([message(1, 'bo', 'Hi')]);
    await render(<ChatScreen />);
    const header = await render(mockHeader!()!);
    expect(header.getByLabelText('More')).toBeTruthy();
    await fireEvent.press(header.getByLabelText('Group voice call'));
    expect(mockStartGroupCall).toHaveBeenCalledWith('g1', 'Lunch', false);
    await fireEvent.press(header.getByLabelText('Group video call'));
    expect(mockStartGroupCall).toHaveBeenLastCalledWith('g1', 'Lunch', true);
    expect(mockStartCall).not.toHaveBeenCalled();
  });

  it('a group call that’s on shows who’s in it, and Join', async () => {
    mockConv = group([message(1, 'bo', 'Hi')]);
    mockChatCall = { callId: 'c9', video: true, since: '2026-12-02T10:00:00Z', people: [{ userId: 'bo', name: 'Bo', username: 'bo', avatarUrl: null }, { userId: 'cy', name: 'Cy', username: 'cy', avatarUrl: null }] };
    await render(<ChatScreen />);
    expect(screen.getByText('Group video call')).toBeTruthy();
    expect(screen.getByText('Bo and Cy')).toBeTruthy();
    await fireEvent.press(screen.getByLabelText('Join the group call'));
    expect(mockStartGroupCall).toHaveBeenCalledWith('g1', 'Lunch', true);
  });

  it('a group’s calls say so, with no call back', async () => {
    mockConv = group([
      message(1, 'bo', 'Group voice call · 12:04', { call: { outcome: 'answered', seconds: 724, video: false } }),
      message(2, 'cy', 'Missed group video call', { call: { outcome: 'missed', video: true } }),
    ]);
    await render(<ChatScreen />);
    expect(screen.getByText('Group voice call · 12:04')).toBeTruthy();
    expect(screen.getByText('Missed group video call')).toBeTruthy();
    expect(screen.queryByLabelText('Call back')).toBeNull();
  });

  it('shows calls as rows, with call back', async () => {
    mockConv = conversation([
      message(1, 'bo', 'Missed video call', { call: { outcome: 'missed', video: true } }),
      message(2, 'me', 'Voice call · 4:12', { call: { outcome: 'answered', seconds: 252, video: false } }),
    ]);
    await render(<ChatScreen />);
    expect(screen.getAllByTestId('call-row')).toHaveLength(2);
    expect(screen.getByText('Missed video call')).toBeTruthy();
    expect(screen.getByText('Voice call · 4:12')).toBeTruthy();
    await fireEvent.press(screen.getAllByLabelText('Call back').at(-1)!);
    expect(mockStartCall).toHaveBeenCalledWith('g1', expect.objectContaining({ userId: 'bo' }), true);
  });
});
