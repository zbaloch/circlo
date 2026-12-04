import { AppState, Platform } from 'react-native';

import { allowAfterAnsweringOnPhone, answerCamera, answerMicrophone, askForCallsUpFront, offerForCallsNow } from '@/lib/microphone';

// Owner 2026-12-04: on Android, answering a call on the phone's own screen with Circlo minimised didn't connect when the
// microphone hadn't been allowed yet; opened, Circlo asked and the call went through. Android brings Circlo to the front
// when a call is answered there, so Circlo now asks then and answers; and it asks once up front, before any call rings.
type Perm = { granted: boolean; status: string; canAskAgain: boolean };
let mockMicPerm: Perm = { granted: false, status: 'undetermined', canAskAgain: true };
const mockRequest = jest.fn(async (): Promise<Perm> => ({ granted: true, status: 'granted', canAskAgain: true }));
jest.mock('expo-audio', () => ({
  getRecordingPermissionsAsync: async () => mockMicPerm,
  requestRecordingPermissionsAsync: () => mockRequest(),
}));
let mockCamPerm: Perm = { granted: false, status: 'undetermined', canAskAgain: true };
jest.mock('expo-camera', () => ({
  Camera: {
    getCameraPermissionsAsync: async () => mockCamPerm,
    requestCameraPermissionsAsync: async () => ({ granted: true, status: 'granted', canAskAgain: true }),
  },
}));
const mockPush = jest.fn();
jest.mock('expo-router', () => ({ router: { push: (p: unknown) => mockPush(p) } }));
const mockStore = new Map<string, string>();
jest.mock('@/lib/storage', () => ({
  getItem: async (k: string) => mockStore.get(k) ?? null,
  setItem: async (k: string, v: string) => void mockStore.set(k, v),
}));

type AppStateListener = (s: string) => void;
let listeners: AppStateListener[] = [];
let mockAppState = 'background';
Object.defineProperty(AppState, 'currentState', { get: () => mockAppState, configurable: true });
beforeEach(() => {
  jest.clearAllMocks();
  mockStore.clear();
  listeners = [];
  mockMicPerm = { granted: false, status: 'undetermined', canAskAgain: true };
  mockCamPerm = { granted: false, status: 'undetermined', canAskAgain: true };
  mockAppState = 'background';
  jest.spyOn(AppState, 'addEventListener').mockImplementation((_type, l) => {
    listeners.push(l as AppStateListener);
    return { remove: () => (listeners = listeners.filter((x) => x !== l)) };
  });
});
afterEach(() => jest.useRealTimers());

const comeToFront = () => {
  mockAppState = 'active';
  listeners.forEach((l) => l('active'));
};
const flush = () => new Promise<void>((r) => setTimeout(r, 0));

describe('answering on the phone’s own call screen', () => {
  it('Android: once Circlo comes to the front, its page asks, and a yes answers the call', async () => {
    jest.replaceProperty(Platform, 'OS', 'android');
    const answer = allowAfterAnsweringOnPhone('microphone');
    await flush();
    expect(mockPush).not.toHaveBeenCalled(); // not while Circlo is still behind the call screen
    comeToFront();
    await flush();
    expect(mockPush).toHaveBeenCalledWith('/enable-microphone');
    await answerMicrophone(true);
    await expect(answer).resolves.toBe('granted');
  });

  it('already allowed: nothing to ask', async () => {
    mockMicPerm = { granted: true, status: 'granted', canAskAgain: true };
    await expect(allowAfterAnsweringOnPhone('microphone')).resolves.toBe('granted');
    expect(mockPush).not.toHaveBeenCalled();
  });

  it('turned off in Settings: blocked, without asking', async () => {
    mockMicPerm = { granted: false, status: 'denied', canAskAgain: false };
    await expect(allowAfterAnsweringOnPhone('microphone')).resolves.toBe('blocked');
    expect(mockPush).not.toHaveBeenCalled();
  });

  it('iPhone: its lock screen keeps Circlo in the background, so it can’t ask there', async () => {
    jest.replaceProperty(Platform, 'OS', 'ios');
    await expect(allowAfterAnsweringOnPhone('microphone')).resolves.toBe('denied');
    expect(mockPush).not.toHaveBeenCalled();
  });

  it('Android: Circlo never came to the front (the phone stayed locked): not allowed, after a while', async () => {
    jest.useFakeTimers();
    jest.replaceProperty(Platform, 'OS', 'android');
    const answer = allowAfterAnsweringOnPhone('microphone');
    await jest.advanceTimersByTimeAsync(10_000);
    await expect(answer).resolves.toBe('denied');
    expect(mockPush).not.toHaveBeenCalled();
  });
});

describe('asking up front, so the first call (voice or video) can be answered anywhere', () => {
  it('asks once each, while the phone has never been asked', async () => {
    await expect(offerForCallsNow('microphone')).resolves.toBe(true);
    await expect(offerForCallsNow('microphone')).resolves.toBe(false); // "Not now" isn't asked again
    await expect(offerForCallsNow('camera')).resolves.toBe(true);
    await expect(offerForCallsNow('camera')).resolves.toBe(false);
  });

  it('not when it’s allowed already, or turned off in Settings', async () => {
    mockMicPerm = { granted: true, status: 'granted', canAskAgain: true };
    await expect(offerForCallsNow('microphone')).resolves.toBe(false);
    mockStore.clear();
    mockMicPerm = { granted: false, status: 'denied', canAskAgain: false };
    await expect(offerForCallsNow('microphone')).resolves.toBe(false);
  });

  // Owner 2026-12-04: "it may be that the first call is video", so the camera too.
  it('the microphone, then the camera for video calls', async () => {
    mockAppState = 'active';
    const asking = askForCallsUpFront();
    await flush();
    expect(mockPush).toHaveBeenLastCalledWith('/enable-microphone');
    mockMicPerm = { granted: true, status: 'granted', canAskAgain: true };
    await answerMicrophone(true);
    await flush();
    expect(mockPush).toHaveBeenLastCalledWith('/enable-camera');
    await answerCamera(true);
    await asking;
    expect(mockPush).toHaveBeenCalledTimes(2);
  });

  it('no camera page after "Not now" to the microphone: calls need the microphone first', async () => {
    mockAppState = 'active';
    const asking = askForCallsUpFront();
    await flush();
    await answerMicrophone(false);
    await asking;
    expect(mockPush).toHaveBeenCalledTimes(1);
  });
});

describe('answering a video call on the phone’s screen', () => {
  it('Android: asks for the camera too, once Circlo is in front', async () => {
    mockAppState = 'active';
    const answer = allowAfterAnsweringOnPhone('camera');
    await flush();
    expect(mockPush).toHaveBeenCalledWith('/enable-camera');
    await answerCamera(true);
    await expect(answer).resolves.toBe('granted');
  });
});
