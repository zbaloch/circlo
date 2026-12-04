import { act } from '@testing-library/react-native';

import { callLine } from '@/components/call-row';
import {
  answerCall,
  callClock,
  callName,
  callStatus,
  declineCall,
  endCall,
  getCall,
  refresh,
  resetCallsForTests,
  startCall,
  startGroupCall,
  toggleCamera,
  toggleMute,
  watchCalls,
} from '@/lib/calls';
import type { SystemCallEvents } from '@/lib/system-calls';

// ---------- stand-ins: the server, WebRTC, the phone's call audio, permissions ----------

type Reply = { status: number; data?: unknown; error?: unknown };
const mockCalls: { method: string; path: string; body?: unknown; params?: unknown }[] = [];
let mockReplies: Record<string, Reply | ((body: unknown) => Reply)> = {};
const reply = (method: string, path: string, opts?: { body?: unknown; params?: unknown }) => {
  mockCalls.push({ method, path, body: opts?.body, params: opts?.params });
  const r = mockReplies[`${method} ${path}`];
  const out = typeof r === 'function' ? r(opts?.body) : (r ?? { status: 200, data: {} });
  return Promise.resolve({ data: out.data, error: out.error, response: { status: out.status } });
};
jest.mock('@/api/client', () => ({
  api: {
    GET: (path: string, opts?: { params?: unknown }) => reply('GET', path, opts),
    POST: (path: string, opts?: { body?: unknown; params?: unknown }) => reply('POST', path, opts),
  },
  ok: (r: { data: unknown }) => r.data,
}));

type Listener = (e: unknown) => void;
const mockPeers: ReturnType<typeof mockPeer>[] = [];
function mockPeer() {
  const listeners: Record<string, Listener[]> = {};
  const transceivers: { sender: { track: unknown; replaceTrack: jest.Mock }; receiver: { track: { kind: string } }; direction: string }[] = [];
  const p = {
    connectionState: 'new',
    remoteDescription: null as unknown,
    listeners,
    transceivers,
    addTransceiver: jest.fn((trackOrKind: { kind?: string } | string) => {
      const kind = typeof trackOrKind === 'string' ? trackOrKind : (trackOrKind.kind ?? 'audio');
      const t = { sender: { track: typeof trackOrKind === 'string' ? null : trackOrKind, replaceTrack: jest.fn(async () => {}) }, receiver: { track: { kind } }, direction: 'sendrecv' };
      transceivers.push(t);
      return t;
    }),
    getTransceivers: () => transceivers,
    createOffer: jest.fn(async () => ({ type: 'offer', sdp: 'o' })),
    createAnswer: jest.fn(async () => ({ type: 'answer', sdp: 'a' })),
    setLocalDescription: jest.fn(async () => {}),
    setRemoteDescription: jest.fn(async (d: unknown) => {
      p.remoteDescription = d;
      // A callee's offer brings their two lines.
      if ((d as { type: string }).type === 'offer' && transceivers.length === 0) {
        for (const kind of ['audio', 'video']) transceivers.push({ sender: { track: null, replaceTrack: jest.fn(async () => {}) }, receiver: { track: { kind } }, direction: 'recvonly' });
      }
    }),
    addIceCandidate: jest.fn(async () => {}),
    addEventListener: (type: string, l: Listener) => {
      (listeners[type] ??= []).push(l);
    },
    fire(type: string, e: unknown = {}) {
      (listeners[type] ?? []).forEach((l) => l(e));
    },
    close: jest.fn(),
  };
  return p;
}
const mockTrack = (kind: string) => ({ kind, id: `${kind}-1`, enabled: true, stop: jest.fn() });
jest.mock('@/lib/rtc', () => ({
  newPeer: () => {
    const p = mockPeer();
    mockPeers.push(p);
    return p;
  },
  getMedia: async (audio: boolean, camera: string | null) => {
    const tracks = [...(audio ? [mockTrack('audio')] : []), ...(camera ? [mockTrack('video')] : [])];
    return { getTracks: () => tracks, getAudioTracks: () => tracks.filter((t) => t.kind === 'audio'), getVideoTracks: () => tracks.filter((t) => t.kind === 'video') };
  },
  newStream: () => {
    const tracks: unknown[] = [];
    return { getTracks: () => tracks, getAudioTracks: () => [], getVideoTracks: () => tracks, addTrack: (t: unknown) => tracks.push(t), removeTrack: jest.fn() };
  },
}));
const mockAudio = { ring: jest.fn(), stopRinging: jest.fn(), begin: jest.fn(), connected: jest.fn(), speaker: jest.fn(), end: jest.fn(), hasSpeakerChoice: true };
jest.mock('@/lib/call-audio', () => ({
  get callAudio() {
    return mockAudio;
  },
}));
let mockMic = 'granted';
let mockCam = 'granted';
jest.mock('@/lib/microphone', () => ({
  ensureMicrophone: async () => mockMic,
  ensureCamera: async () => mockCam,
  allowAfterAnsweringOnPhone: (kind: string) => mockAfterPhone(kind),
}));
const mockAfterPhone = jest.fn(async (kind: string) => (kind === 'camera' ? mockCam : mockMic));
const mockAlert = jest.fn();
jest.mock('@/lib/dialog', () => ({ showAlert: (...a: unknown[]) => mockAlert(...a) }));
// The phone's own call screens (CallKit / Telecom): off unless a test turns them on.
let mockPhone: SystemCallEvents | null = null;
const mockSystem = {
  available: false,
  listen: jest.fn((events: SystemCallEvents) => {
    mockPhone = events;
    return () => {};
  }),
  forgetToken: jest.fn(),
  incoming: jest.fn(async () => true),
  outgoing: jest.fn(async () => {}),
  has: jest.fn((id: string | null): boolean => mockSystem.available && !!id),
  connected: jest.fn(),
  failedToAnswer: jest.fn(),
  ended: jest.fn(),
  hangUp: jest.fn(),
  mute: jest.fn(),
  video: jest.fn(),
  speaker: jest.fn(),
};
jest.mock('@/lib/system-calls', () => ({
  get systemCalls() {
    return mockSystem;
  },
}));
const mockPush = jest.fn();
jest.mock('expo-router', () => ({ router: { push: (p: unknown) => mockPush(p), back: jest.fn(), canGoBack: () => true } }));
jest.mock('@/lib/live', () => ({ onLiveChange: () => () => {} }));

const sara = { userId: 'sara', name: 'Sara', username: 'sara', avatarUrl: null };
const ice = [{ urls: ['turn:turn.example.com:3478?transport=udp'], username: '1:abc', credential: 'x' }];
const call = (extra: object) => ({ callId: 'c1', chatId: 'g1', person: sara, direction: 'out', video: false, state: 'ringing', since: '2026-12-01T10:00:00Z', ...extra });
const signals = (list: { seq: number; type: string; data: string; from?: string }[]) => ({ status: 200, data: { signals: list } });
const sent = (type: string) => mockCalls.filter((c) => c.path === '/v1/calls/{callId}/signals' && c.method === 'POST' && (c.body as { type: string }).type === type);

beforeEach(() => {
  jest.useFakeTimers();
  jest.clearAllMocks();
  mockCalls.length = 0;
  mockPeers.length = 0;
  mockMic = 'granted';
  mockCam = 'granted';
  mockReplies = {};
  mockSystem.available = false;
  mockPhone = null;
  resetCallsForTests();
});
afterEach(() => {
  jest.useRealTimers();
});

describe('calling someone', () => {
  it('rings them, connects when they answer, and hangs up', async () => {
    mockReplies['POST /v1/calls'] = { status: 201, data: { call: call({}), iceServers: ice } };
    await act(async () => {
      expect(await startCall('g1', { userId: 'sara', name: 'Sara' }, false)).toBeNull();
    });
    expect(mockCalls.find((c) => c.path === '/v1/calls')?.body).toEqual({ chatId: 'g1', video: false });
    expect(getCall()).toMatchObject({ phase: 'outgoing', callId: 'c1', person: { name: 'Sara' } });
    expect(mockPush).toHaveBeenCalledWith('/call');
    expect(mockAudio.begin).toHaveBeenCalledWith(false, true, false);
    // The offer goes at once, so the call connects the moment it's answered.
    expect(sent('offer')).toHaveLength(1);
    const peer = mockPeers[0];
    peer.fire('icecandidate', { candidate: { candidate: 'candidate:1', sdpMid: '0', sdpMLineIndex: 0 } });
    expect(sent('candidate')).toHaveLength(1);

    // They answer on their phone.
    mockReplies['GET /v1/calls/current'] = { status: 200, data: { call: call({ state: 'connected' }), iceServers: ice } };
    mockReplies['GET /v1/calls/{callId}/signals'] = signals([
      { seq: 1, type: 'answer', data: JSON.stringify({ type: 'answer', sdp: 'a' }) },
      { seq: 2, type: 'candidate', data: JSON.stringify({ candidate: 'candidate:2' }) },
      { seq: 3, type: 'camera', data: 'off' },
    ]);
    await act(async () => refresh());
    expect(getCall().phase).toBe('connecting');
    expect(peer.setRemoteDescription).toHaveBeenCalledWith({ type: 'answer', sdp: 'a' });
    expect(peer.addIceCandidate).toHaveBeenCalledWith({ candidate: 'candidate:2' });
    await act(async () => {
      peer.connectionState = 'connected';
      peer.fire('connectionstatechange');
    });
    expect(getCall().phase).toBe('connected');
    expect(mockAudio.connected).toHaveBeenCalled();

    // Mute, and the heartbeat keeps it alive on the server.
    act(() => toggleMute());
    expect(getCall().muted).toBe(true);
    await act(async () => {
      jest.advanceTimersByTime(10_000);
    });
    expect(mockCalls.some((c) => c.path === '/v1/calls/{callId}/alive')).toBe(true);

    act(() => endCall());
    expect(sent('bye')).toHaveLength(1);
    expect(mockCalls.some((c) => c.path === '/v1/calls/{callId}/end')).toBe(true);
    expect(peer.close).toHaveBeenCalled();
    expect(mockAudio.end).toHaveBeenCalled();
    expect(getCall()).toMatchObject({ phase: 'ended', ended: 'ended' });
    act(() => {
      jest.advanceTimersByTime(3_000);
    });
    expect(getCall().phase).toBe('idle');
  });

  it('says why it couldn’t call', async () => {
    mockReplies['POST /v1/calls'] = { status: 409, error: { error: 'busy' } };
    expect(await startCall('g1', { userId: 'sara', name: 'Sara' }, false)).toBe('Sara is on another call.');
    mockReplies['POST /v1/calls'] = { status: 503, error: { error: 'calls_off' } };
    expect(await startCall('g1', { userId: 'sara', name: 'Sara' }, false)).toBe('Calls aren’t available yet.');
    mockMic = 'blocked';
    expect(await startCall('g1', { userId: 'sara', name: 'Sara' }, false)).toContain('Settings');
    expect(getCall().phase).toBe('idle');
  });

  it('shows “No answer” when they don’t pick up', async () => {
    mockReplies['POST /v1/calls'] = { status: 201, data: { call: call({}), iceServers: ice } };
    await act(async () => {
      await startCall('g1', { userId: 'sara', name: 'Sara' }, false);
    });
    mockReplies['GET /v1/calls/current'] = { status: 204 };
    mockReplies['GET /v1/calls/{callId}/signals'] = signals([]);
    await act(async () => refresh());
    expect(getCall()).toMatchObject({ phase: 'ended', ended: 'unanswered' });
  });

  it('shows “Declined” when they decline', async () => {
    mockReplies['POST /v1/calls'] = { status: 201, data: { call: call({}), iceServers: ice } };
    await act(async () => {
      await startCall('g1', { userId: 'sara', name: 'Sara' }, true);
    });
    expect(getCall()).toMatchObject({ video: true, cameraOn: true, speaker: true });
    mockReplies['GET /v1/calls/{callId}/signals'] = signals([{ seq: 1, type: 'bye', data: 'declined' }]);
    await act(async () => refresh());
    expect(getCall()).toMatchObject({ phase: 'ended', ended: 'declined' });
  });
});

describe('being called', () => {
  const ringing = { status: 200, data: { call: call({ direction: 'in', video: true }), iceServers: ice } };

  it('rings, and answering connects with my camera', async () => {
    mockReplies['GET /v1/calls/current'] = ringing;
    await act(async () => refresh());
    expect(getCall()).toMatchObject({ phase: 'incoming', person: { name: 'Sara' }, video: true });
    expect(mockAudio.ring).toHaveBeenCalled();

    mockReplies['POST /v1/calls/{callId}/answer'] = { status: 200, data: { call: call({ direction: 'in', video: true, state: 'connected' }), iceServers: ice } };
    mockReplies['GET /v1/calls/{callId}/signals'] = signals([
      { seq: 1, type: 'offer', data: JSON.stringify({ type: 'offer', sdp: 'o' }) },
      { seq: 2, type: 'candidate', data: JSON.stringify({ candidate: 'candidate:9' }) },
    ]);
    await act(async () => {
      expect(await answerCall(true)).toBeNull();
    });
    expect(mockAudio.stopRinging).toHaveBeenCalled();
    expect(mockPush).toHaveBeenCalledWith('/call');
    const peer = mockPeers[0];
    expect(peer.setRemoteDescription).toHaveBeenCalledWith({ type: 'offer', sdp: 'o' });
    expect(peer.createAnswer).toHaveBeenCalled();
    expect(sent('answer')).toHaveLength(1);
    expect(peer.addIceCandidate).toHaveBeenCalledWith({ candidate: 'candidate:9' });
    // My microphone and camera go on their lines.
    expect(peer.transceivers.map((t) => t.sender.replaceTrack.mock.calls[0]?.[0]?.kind)).toEqual(['audio', 'video']);
    expect(getCall()).toMatchObject({ phase: 'connecting', cameraOn: true });
    // The camera off and on again; they're told.
    await act(async () => {
      await toggleCamera();
    });
    expect(getCall().cameraOn).toBe(false);
    expect(sent('camera').map((c) => (c.body as { data: string }).data)).toContain('off');
  });

  it('declining tells the caller and stops ringing; it doesn’t ring again', async () => {
    mockReplies['GET /v1/calls/current'] = ringing;
    await act(async () => refresh());
    act(() => declineCall());
    expect(mockAudio.stopRinging).toHaveBeenCalled();
    expect(mockCalls.some((c) => c.path === '/v1/calls/{callId}/decline')).toBe(true);
    expect(sent('bye').map((c) => (c.body as { data: string }).data)).toEqual(['declined']);
    expect(getCall().phase).toBe('idle');
    await act(async () => refresh());
    expect(getCall().phase).toBe('idle');
  });

  it('stops ringing when answered on another of my devices, or when they give up', async () => {
    mockReplies['GET /v1/calls/current'] = ringing;
    await act(async () => refresh());
    mockReplies['GET /v1/calls/current'] = { status: 200, data: { call: call({ direction: 'in', video: true, state: 'connected' }), iceServers: ice } };
    await act(async () => refresh());
    expect(getCall().phase).toBe('idle');
    expect(mockAudio.stopRinging).toHaveBeenCalled();

    resetCallsForTests();
    mockReplies['GET /v1/calls/current'] = { status: 200, data: { call: call({ callId: 'c2', direction: 'in' }), iceServers: ice } };
    await act(async () => refresh());
    expect(getCall().phase).toBe('incoming');
    mockReplies['GET /v1/calls/current'] = { status: 204 };
    await act(async () => refresh());
    expect(getCall().phase).toBe('idle');
  });
});

describe('words', () => {
  it('says the time and the status', () => {
    expect(callClock(42_000)).toBe('0:42');
    expect(callClock(3_723_000)).toBe('1:02:03');
    expect(callStatus({ phase: 'outgoing', ended: null, connectedAt: null }, 0)).toBe('Calling…');
    expect(callStatus({ phase: 'connected', ended: null, connectedAt: 1_000 }, 73_000)).toBe('1:12');
    expect(callStatus({ phase: 'ended', ended: 'unanswered', connectedAt: null }, 0)).toBe('No answer');
    expect(callStatus({ phase: 'ended', ended: 'failed', connectedAt: null }, 0)).toBe('Call dropped');
  });

  it('says how a call in the chat went', () => {
    expect(callLine({ outcome: 'answered', seconds: 252, video: false }, true)).toBe('Voice call · 4:12');
    expect(callLine({ outcome: 'missed', video: true }, false)).toBe('Missed video call');
    expect(callLine({ outcome: 'missed', video: false }, true)).toBe('No answer · voice call');
    expect(callLine({ outcome: 'declined', video: false }, false)).toBe('Declined voice call');
  });
});

describe('the phone’s own call screens (calls ring with Circlo closed)', () => {
  const ringing = { status: 200, data: { call: call({ direction: 'in', video: true }), iceServers: ice } };
  const answered = { status: 200, data: { call: call({ direction: 'in', video: true, state: 'connected' }), iceServers: ice } };
  const offer = signals([{ seq: 1, type: 'offer', data: JSON.stringify({ type: 'offer', sdp: 'o' }) }]);
  const flush = () =>
    act(async () => {
      for (let i = 0; i < 20; i++) await Promise.resolve();
    });
  let stop: () => void = () => {};
  beforeEach(() => {
    mockSystem.available = true;
    stop = watchCalls();
  });
  afterEach(() => stop());

  it('a call for me rings on the phone, not over the app; answering there connects; hanging up there ends it', async () => {
    mockReplies['GET /v1/calls/current'] = ringing;
    await act(async () => refresh());
    expect(mockSystem.incoming).toHaveBeenCalledWith(expect.objectContaining({ callId: 'c1', chatId: 'g1', person: expect.objectContaining({ name: 'Sara' }), video: true }));
    expect(mockAudio.ring).not.toHaveBeenCalled();
    expect(getCall()).toMatchObject({ phase: 'incoming', onPhone: true });

    mockReplies['POST /v1/calls/{callId}/answer'] = answered;
    mockReplies['GET /v1/calls/{callId}/signals'] = offer;
    act(() => mockPhone!.answered('c1'));
    await flush();
    expect(mockCalls.some((c) => c.path === '/v1/calls/{callId}/answer')).toBe(true);
    expect(mockPush).toHaveBeenCalledWith('/call');
    expect(mockAudio.begin).toHaveBeenCalledWith(true, false, true);
    expect(sent('answer')).toHaveLength(1);
    await act(async () => {
      mockPeers[0].connectionState = 'connected';
      mockPeers[0].fire('connectionstatechange');
    });
    expect(mockSystem.connected).toHaveBeenCalledWith('c1');

    // Muted with the phone's button: Circlo's button follows.
    act(() => mockPhone!.muted('c1', true));
    expect(getCall().muted).toBe(true);
    expect(mockSystem.mute).not.toHaveBeenCalled();

    // Hung up on the phone's screen: the call ends, and the phone isn't told again.
    act(() => mockPhone!.ended('c1'));
    expect(mockCalls.some((c) => c.path === '/v1/calls/{callId}/end')).toBe(true);
    expect(sent('bye')).toHaveLength(1);
    expect(mockSystem.hangUp).not.toHaveBeenCalled();
    expect(mockSystem.ended).not.toHaveBeenCalled();
  });

  it('answered on the lock screen with Circlo closed: it finds the call, then answers', async () => {
    mockReplies['GET /v1/calls/current'] = ringing;
    mockReplies['POST /v1/calls/{callId}/answer'] = answered;
    mockReplies['GET /v1/calls/{callId}/signals'] = offer;
    act(() => mockPhone!.answered('c1'));
    await flush();
    expect(mockCalls.some((c) => c.path === '/v1/calls/{callId}/answer')).toBe(true);
    expect(getCall()).toMatchObject({ phase: 'connecting', callId: 'c1' });
  });

  it('without the microphone allowed, answering on the lock screen fails there, declines and says why', async () => {
    mockMic = 'denied';
    mockReplies['GET /v1/calls/current'] = ringing;
    await act(async () => refresh());
    act(() => mockPhone!.answered('c1'));
    await flush();
    expect(mockSystem.failedToAnswer).toHaveBeenCalledWith('c1');
    expect(mockCalls.some((c) => c.path === '/v1/calls/{callId}/decline')).toBe(true);
    expect(mockCalls.some((c) => c.path === '/v1/calls/{callId}/answer')).toBe(false);
    expect(getCall().phase).toBe('idle');
    expect(mockAlert).toHaveBeenCalledWith('Call', 'Circlo needs your microphone to answer calls. Allow it, and the next call goes through.');
  });

  // Owner 2026-12-04: answered on Android's call screen with the microphone not yet allowed, it didn't connect.
  it('answering on the phone’s screen asks for the microphone (and the camera) the way it can there, then connects', async () => {
    mockReplies['GET /v1/calls/current'] = ringing;
    mockReplies['POST /v1/calls/{callId}/answer'] = answered;
    mockReplies['GET /v1/calls/{callId}/signals'] = offer;
    await act(async () => refresh());
    act(() => mockPhone!.answered('c1'));
    await flush();
    expect(mockAfterPhone).toHaveBeenCalledWith('microphone');
    expect(mockAfterPhone).toHaveBeenCalledWith('camera');
    expect(mockCalls.some((c) => c.path === '/v1/calls/{callId}/answer')).toBe(true);
    expect(mockAlert).not.toHaveBeenCalled();
  });

  it('turned off in Settings: answering on the phone’s screen says where to turn it on', async () => {
    mockMic = 'blocked';
    mockReplies['GET /v1/calls/current'] = ringing;
    await act(async () => refresh());
    act(() => mockPhone!.answered('c1'));
    await flush();
    expect(mockAlert).toHaveBeenCalledWith('Call', 'Turn on the microphone for Circlo in Settings to answer calls.');
  });

  it('declined on the phone’s screen: the caller hears it', async () => {
    mockReplies['GET /v1/calls/current'] = ringing;
    await act(async () => refresh());
    act(() => mockPhone!.ended('c1'));
    expect(mockCalls.some((c) => c.path === '/v1/calls/{callId}/decline')).toBe(true);
    expect(mockSystem.hangUp).not.toHaveBeenCalled();
    expect(getCall().phase).toBe('idle');
  });

  it('a push rang it first: the app catches up', async () => {
    mockReplies['GET /v1/calls/current'] = ringing;
    act(() => mockPhone!.reported('c1'));
    await flush();
    expect(getCall()).toMatchObject({ phase: 'incoming', callId: 'c1', onPhone: true });
  });

  it('stops ringing on the phone when answered on another device, or when they give up', async () => {
    mockReplies['GET /v1/calls/current'] = ringing;
    await act(async () => refresh());
    mockReplies['GET /v1/calls/current'] = answered;
    await act(async () => refresh());
    expect(mockSystem.ended).toHaveBeenCalledWith('c1', 'answeredElsewhere');

    mockReplies['GET /v1/calls/current'] = { status: 200, data: { call: call({ callId: 'c2', direction: 'in' }), iceServers: ice } };
    await act(async () => refresh());
    mockReplies['GET /v1/calls/current'] = { status: 204 };
    await act(async () => refresh());
    expect(mockSystem.ended).toHaveBeenCalledWith('c2', 'remoteEnded');
  });

  it('my own calls are calls on the phone too', async () => {
    mockReplies['POST /v1/calls'] = { status: 201, data: { call: call({}), iceServers: ice } };
    await act(async () => {
      await startCall('g1', { userId: 'sara', name: 'Sara' }, false);
    });
    expect(mockSystem.outgoing).toHaveBeenCalledWith('c1', { userId: 'sara', name: 'Sara' }, false);
    expect(mockAudio.begin).toHaveBeenCalledWith(false, true, true);
    act(() => toggleMute());
    expect(mockSystem.mute).toHaveBeenCalledWith('c1', true);
    act(() => endCall());
    expect(mockSystem.hangUp).toHaveBeenCalledWith('c1');

    // Not answered: the phone hears why.
    act(() => {
      jest.advanceTimersByTime(3_000);
    });
    mockReplies['POST /v1/calls'] = { status: 201, data: { call: call({ callId: 'c3' }), iceServers: ice } };
    await act(async () => {
      await startCall('g1', { userId: 'sara', name: 'Sara' }, false);
    });
    mockReplies['GET /v1/calls/current'] = { status: 204 };
    mockReplies['GET /v1/calls/{callId}/signals'] = signals([]);
    await act(async () => refresh());
    expect(mockSystem.ended).toHaveBeenCalledWith('c3', 'unanswered');
  });
});

// Owner 2026-12-02: "group calls can be made too" (chose peer-to-peer, up to six): each phone connects to each of the others.
describe('group calls', () => {
  const ben = { userId: 'ben', name: 'Ben', username: 'ben', avatarUrl: null };
  const cy = { userId: 'cy', name: 'Cy', username: 'cy', avatarUrl: null };
  const groupCall = (extra: object) => call({ group: true, title: 'Lunch', people: [], ...extra });
  const offerFrom = (seq: number, from: string) => ({ seq, type: 'offer', data: JSON.stringify({ type: 'offer', sdp: `o-${from}` }), from });
  const to = (type: string) => sent(type).map((c) => (c.body as { to?: string }).to);
  beforeEach(() => {
    mockReplies['GET /v1/calls/{callId}/signals'] = signals([]);
  });

  it('rings the group; whoever joins offers to me, and I answer each of them', async () => {
    mockReplies['POST /v1/calls'] = { status: 201, data: { call: groupCall({}), iceServers: ice } };
    await act(async () => {
      expect(await startGroupCall('g1', 'Lunch', false)).toBeNull();
    });
    expect(getCall()).toMatchObject({ phase: 'outgoing', group: true, title: 'Lunch', people: [] });
    expect(callName(getCall())).toBe('Lunch');
    expect(mockAudio.begin).toHaveBeenCalledWith(false, true, false);
    // Nobody to offer to yet.
    expect(sent('offer')).toHaveLength(0);

    // Ben joins and offers.
    mockReplies['GET /v1/calls/current'] = { status: 200, data: { call: groupCall({ state: 'connected', people: [ben] }), iceServers: ice } };
    mockReplies['GET /v1/calls/{callId}/signals'] = signals([offerFrom(1, 'ben'), { seq: 2, type: 'candidate', data: JSON.stringify({ candidate: 'c-ben' }), from: 'ben' }]);
    await act(async () => refresh());
    expect(getCall().phase).toBe('connecting');
    expect(getCall().people.map((p) => p.name)).toEqual(['Ben']);
    expect(mockPeers[0].setRemoteDescription).toHaveBeenCalledWith({ type: 'offer', sdp: 'o-ben' });
    expect(mockPeers[0].addIceCandidate).toHaveBeenCalledWith({ candidate: 'c-ben' });
    expect(to('answer')).toEqual(['ben']);

    // Then Cy.
    mockReplies['GET /v1/calls/current'] = { status: 200, data: { call: groupCall({ state: 'connected', people: [ben, cy] }), iceServers: ice } };
    mockReplies['GET /v1/calls/{callId}/signals'] = signals([offerFrom(3, 'cy')]);
    await act(async () => refresh());
    expect(mockPeers).toHaveLength(2);
    expect(to('answer')).toEqual(['ben', 'cy']);
    await act(async () => {
      mockPeers[0].connectionState = 'connected';
      mockPeers[0].fire('connectionstatechange');
    });
    expect(getCall().phase).toBe('connected');
    expect(getCall().people.find((p) => p.userId === 'ben')?.connected).toBe(true);

    // My camera goes to both, and each is told.
    await act(async () => {
      await toggleCamera();
    });
    expect(getCall().cameraOn).toBe(true);
    for (const p of mockPeers) expect(p.transceivers[1].sender.replaceTrack).toHaveBeenLastCalledWith(expect.objectContaining({ kind: 'video' }));
    expect(sent('camera').filter((c) => (c.body as { data: string }).data === 'on').map((c) => (c.body as { to?: string }).to)).toEqual(['ben', 'cy']);
    // Cy's camera.
    mockReplies['GET /v1/calls/{callId}/signals'] = signals([{ seq: 4, type: 'camera', data: 'on', from: 'cy' }]);
    await act(async () => refresh());
    expect(getCall().people.find((p) => p.userId === 'cy')?.camera).toBe(true);

    // Ben leaves: his connection goes; it goes on with Cy.
    mockReplies['GET /v1/calls/current'] = { status: 200, data: { call: groupCall({ state: 'connected', people: [cy] }), iceServers: ice } };
    mockReplies['GET /v1/calls/{callId}/signals'] = signals([]);
    await act(async () => refresh());
    expect(mockPeers[0].close).toHaveBeenCalled();
    expect(mockPeers[1].close).not.toHaveBeenCalled();
    expect(getCall().people.map((p) => p.userId)).toEqual(['cy']);

    // I leave: the server tells the others (no signal to each).
    act(() => endCall());
    expect(mockCalls.some((c) => c.path === '/v1/calls/{callId}/end')).toBe(true);
    expect(sent('bye')).toHaveLength(0);
    expect(mockPeers[1].close).toHaveBeenCalled();
    expect(getCall()).toMatchObject({ phase: 'ended', people: [] });
  });

  it('joining one that’s on: I offer to everyone in it', async () => {
    mockReplies['POST /v1/calls'] = { status: 201, data: { call: groupCall({ state: 'connected', direction: 'in', people: [sara, ben] }), iceServers: ice } };
    await act(async () => {
      expect(await startGroupCall('g1', 'Lunch', true)).toBeNull();
    });
    expect(getCall()).toMatchObject({ phase: 'connecting', cameraOn: true });
    // No ringing tone when joining.
    expect(mockAudio.begin).toHaveBeenCalledWith(true, false, false);
    expect(to('offer')).toEqual(['sara', 'ben']);
    expect(mockPeers).toHaveLength(2);
    mockReplies['GET /v1/calls/current'] = { status: 200, data: { call: groupCall({ state: 'connected', direction: 'in', people: [sara, ben] }), iceServers: ice } };
    // My heartbeat starts at once.
    await act(async () => {
      jest.advanceTimersByTime(10_000);
    });
    expect(mockCalls.some((c) => c.path === '/v1/calls/{callId}/alive')).toBe(true);

    mockReplies['GET /v1/calls/{callId}/signals'] = signals([{ seq: 1, type: 'answer', data: JSON.stringify({ type: 'answer', sdp: 'a-sara' }), from: 'sara' }]);
    await act(async () => refresh());
    expect(mockPeers[0].setRemoteDescription).toHaveBeenCalledWith({ type: 'answer', sdp: 'a-sara' });
    expect(mockPeers[1].setRemoteDescription).not.toHaveBeenCalled();
  });

  it('says when it’s full', async () => {
    mockReplies['POST /v1/calls'] = { status: 409, error: { error: 'call_full' } };
    expect(await startGroupCall('g1', 'Lunch', false)).toBe('This call is full: six people are on it.');
    expect(getCall().phase).toBe('idle');
  });

  it('rings with the group’s title (on the phone’s screen too), and answering offers to those in it', async () => {
    mockSystem.available = true;
    mockReplies['GET /v1/calls/current'] = { status: 200, data: { call: groupCall({ direction: 'in', people: [sara] }), iceServers: ice } };
    await act(async () => refresh());
    expect(getCall()).toMatchObject({ phase: 'incoming', group: true, title: 'Lunch', person: { name: 'Sara' } });
    expect(mockSystem.incoming).toHaveBeenCalledWith(expect.objectContaining({ person: expect.objectContaining({ name: 'Lunch' }) }));

    mockReplies['POST /v1/calls/{callId}/answer'] = { status: 200, data: { call: groupCall({ direction: 'in', state: 'connected', people: [sara, ben] }), iceServers: ice } };
    mockReplies['GET /v1/calls/{callId}/signals'] = signals([]);
    await act(async () => {
      expect(await answerCall(false)).toBeNull();
    });
    expect(to('offer')).toEqual(['sara', 'ben']);
    expect(getCall().people.map((p) => p.name)).toEqual(['Sara', 'Ben']);
  });

  it('declining a group call doesn’t signal anyone', async () => {
    mockReplies['GET /v1/calls/current'] = { status: 200, data: { call: groupCall({ direction: 'in' }), iceServers: ice } };
    await act(async () => refresh());
    act(() => declineCall());
    expect(mockCalls.some((c) => c.path === '/v1/calls/{callId}/decline')).toBe(true);
    expect(sent('bye')).toHaveLength(0);
  });

  it('says how a group call went', () => {
    expect(callLine({ outcome: 'answered', seconds: 724, video: false }, false, true)).toBe('Group voice call · 12:04');
    expect(callLine({ outcome: 'missed', video: true }, false, true)).toBe('Missed group video call');
    expect(callLine({ outcome: 'missed', video: false }, true, true)).toBe('No one joined · group voice call');
  });
});
