import { act, fireEvent, render, screen } from '@testing-library/react-native';

import { ChatScreen } from '@/app/chat/[id]';
import EnableMicrophoneScreen from '@/app/enable-microphone';
import { ensureMicrophone } from '@/lib/microphone';
import type { ChatMessage, Conversation } from '@/lib/messaging';

type Btn = { text: string; onPress?: () => void };

const mockPush = jest.fn();
const mockBack = jest.fn();
jest.mock('expo-router', () => ({
  router: { push: (p: unknown) => mockPush(p), replace: jest.fn(), back: () => mockBack(), canGoBack: () => true },
  useLocalSearchParams: () => ({ id: 'g1' }),
  useNavigation: () => ({ setOptions: jest.fn() }),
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
// The recording bar (tested on its own) hands over a recording when "sent".
let mockRecorderProps: { onSend: (r: { uri: string; durationMs: number }) => void; onCancel: () => void } | null = null;
jest.mock('@/components/voice-recorder', () => ({
  VoiceRecorderBar: (props: { onSend: (r: { uri: string; durationMs: number }) => void; onCancel: () => void }) => {
    mockRecorderProps = props;
    return jest.requireActual('react').createElement('View', { testID: 'voice-recorder' });
  },
}));
const mockVoiceBubbles: { messageId: string; url: string; durationMs: number }[] = [];
jest.mock('@/components/voice-message', () => ({
  VoiceMessage: (props: { messageId: string; url: string; durationMs: number }) => {
    mockVoiceBubbles.push(props);
    return null;
  },
}));
jest.mock('@/lib/voice-player', () => ({ stopVoice: jest.fn() }));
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

describe('voice messages in a chat', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockRecorderProps = null;
    mockVoiceBubbles.length = 0;
    mockPermission = { granted: true, status: 'granted', canAskAgain: true };
    mockConv = conversation([message(1, 'bo', 'Hi')]);
  });

  it('send is a microphone only while nothing is written', async () => {
    await render(<ChatScreen />);
    expect(screen.getByLabelText('Record a voice message')).toBeTruthy();
    expect(screen.queryByLabelText('Send message')).toBeNull();
    await fireEvent(screen.getByLabelText('Message'), 'changeText', 'Hello');
    expect(screen.queryByLabelText('Record a voice message')).toBeNull();
    expect(screen.getByLabelText('Send message')).toBeTruthy();
  });

  it('records, then uploads and sends one audio attachment and no words', async () => {
    await render(<ChatScreen />);
    await fireEvent.press(screen.getByLabelText('Record a voice message'));
    expect(await screen.findByTestId('voice-recorder')).toBeTruthy();
    expect(screen.queryByLabelText('Message')).toBeNull();
    await act(async () => mockRecorderProps!.onSend({ uri: 'file:///rec.m4a', durationMs: 4_200 }));
    expect(mockUploadVoice).toHaveBeenCalledWith('file:///rec.m4a', 4_200);
    expect(mockSend).toHaveBeenCalledWith(account, 'g1', '', [{ type: 'audio', objectKey: 'k1', durationMs: 4_200 }], undefined);
    expect(screen.queryByTestId('voice-recorder')).toBeNull();
    expect(screen.getByLabelText('Message')).toBeTruthy();
  });

  it('the bin sends nothing', async () => {
    await render(<ChatScreen />);
    await fireEvent.press(screen.getByLabelText('Record a voice message'));
    await act(async () => mockRecorderProps!.onCancel());
    expect(screen.queryByTestId('voice-recorder')).toBeNull();
    expect(mockUploadVoice).not.toHaveBeenCalled();
    expect(mockSend).not.toHaveBeenCalled();
  });

  it('shows a voice message as a player bubble', async () => {
    mockConv = conversation([message(1, 'bo', '', { media: [{ type: 'audio', url: 'https://media/v.m4a', durationMs: 7_000 } as never] })]);
    await render(<ChatScreen />);
    expect(mockVoiceBubbles[mockVoiceBubbles.length - 1]).toMatchObject({ messageId: 'm1', url: 'https://media/v.m4a', durationMs: 7_000 });
  });

  it('asks on Circlo’s own page first, when the phone hasn’t been asked yet', async () => {
    mockPermission = { granted: false, status: 'undetermined', canAskAgain: true };
    await render(<ChatScreen />);
    await fireEvent.press(screen.getByLabelText('Record a voice message'));
    expect(mockPush).toHaveBeenCalledWith('/enable-microphone');
    expect(screen.queryByTestId('voice-recorder')).toBeNull();
  });

  it('says where to turn it on when it’s been turned off', async () => {
    mockPermission = { granted: false, status: 'denied', canAskAgain: false };
    await render(<ChatScreen />);
    await fireEvent.press(screen.getByLabelText('Record a voice message'));
    expect(mockAlert).toHaveBeenCalledWith('Microphone is off for Circlo', expect.stringContaining('Settings'), expect.any(Array));
    expect(mockPush).not.toHaveBeenCalled();
  });
});

describe('the microphone page', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockPermission = { granted: false, status: 'undetermined', canAskAgain: true };
  });

  it('asks the phone only after “Allow microphone”', async () => {
    const answer = ensureMicrophone();
    await act(async () => {});
    expect(mockPush).toHaveBeenCalledWith('/enable-microphone');
    await render(<EnableMicrophoneScreen />);
    expect(mockRequest).not.toHaveBeenCalled();
    await fireEvent.press(screen.getByText('Allow microphone'));
    expect(mockRequest).toHaveBeenCalled();
    await expect(answer).resolves.toBe('granted');
    expect(mockBack).toHaveBeenCalled();
  });

  it('“Not now” doesn’t ask the phone', async () => {
    const answer = ensureMicrophone();
    await act(async () => {});
    await render(<EnableMicrophoneScreen />);
    await fireEvent.press(screen.getByText('Not now'));
    await expect(answer).resolves.toBe('denied');
    expect(mockRequest).not.toHaveBeenCalled();
  });
});
