import { getRecordingPermissionsAsync, requestRecordingPermissionsAsync } from 'expo-audio';
import { Camera } from 'expo-camera';
import { router } from 'expo-router';
import { AppState, Platform } from 'react-native';

import { getItem, setItem } from '@/lib/storage';

/**
 * The microphone (voice messages, calls) and the camera (video calls) (owner 2026-12-01: explain first, like
 * notifications). The system asks only once, so Circlo's own page (/enable-microphone, /enable-camera) explains why
 * before it does; the system popup follows only a "yes" there.
 *
 * - `granted`: go ahead.
 * - `denied`: not now (the page's "Not now", or the popup's "Don't allow").
 * - `blocked`: turned off for Circlo in Settings; the system won't ask again.
 */
export type MicrophoneAnswer = 'granted' | 'denied' | 'blocked';
export type PermissionAnswer = MicrophoneAnswer;

type Kind = 'microphone' | 'camera';
type Response = { granted: boolean; status: string; canAskAgain: boolean };

const SYSTEM: Record<Kind, { get: () => Promise<Response>; request: () => Promise<Response>; page: '/enable-microphone' | '/enable-camera' }> = {
  microphone: { get: getRecordingPermissionsAsync, request: requestRecordingPermissionsAsync, page: '/enable-microphone' },
  camera: { get: () => Camera.getCameraPermissionsAsync(), request: () => Camera.requestCameraPermissionsAsync(), page: '/enable-camera' },
};

const pending: Partial<Record<Kind, (granted: boolean) => void>> = {};

async function ensure(kind: Kind): Promise<PermissionAnswer> {
  const now = await SYSTEM[kind].get().catch(() => null);
  if (now?.granted) return 'granted';
  if (now && now.status === 'denied' && !now.canAskAgain) return 'blocked';
  return new Promise((resolve) => {
    pending[kind]?.(false);
    pending[kind] = (granted) => resolve(granted ? 'granted' : 'denied');
    router.push(SYSTEM[kind].page);
  });
}

async function answer(kind: Kind, allow: boolean): Promise<boolean> {
  const granted = allow ? ((await SYSTEM[kind].request().catch(() => null))?.granted ?? false) : false;
  settle(kind, granted);
  return granted;
}

function settle(kind: Kind, granted: boolean): void {
  const resolve = pending[kind];
  delete pending[kind];
  resolve?.(granted);
}

/** Whether recording may start, asking on Circlo's page first when the system hasn't been asked yet. */
export const ensureMicrophone = () => ensure('microphone');
/** The microphone page's answer: a "yes" asks the system now. Returns whether the microphone may be used. */
export const answerMicrophone = (allow: boolean) => answer('microphone', allow);
/** Ends a pending ask (the page closed without an answer counts as "Not now"). */
export const settleMicrophone = (granted = false) => settle('microphone', granted);

/** Whether the camera may be used for a video call, asking on Circlo's page first. */
export const ensureCamera = () => ensure('camera');
export const answerCamera = (allow: boolean) => answer('camera', allow);
export const settleCamera = (granted = false) => settle('camera', granted);

/** How long a call answered on Android's call screen waits for Circlo to come to the front before it gives up. */
const FRONT_WAIT_MS = 8_000;

/** Resolves true once Circlo is in front (at once if it is), or false after `waitMs`. */
function inFront(waitMs: number): Promise<boolean> {
  if (AppState.currentState === 'active') return Promise.resolve(true);
  if (waitMs <= 0) return Promise.resolve(false);
  return new Promise((resolve) => {
    const sub = AppState.addEventListener('change', (s) => {
      if (s !== 'active') return;
      clearTimeout(timer);
      sub.remove();
      resolve(true);
    });
    const timer = setTimeout(() => {
      sub.remove();
      resolve(false);
    }, waitMs);
  });
}

/**
 * The microphone (or camera) for a call answered on the phone's own call screen (owner 2026-12-04: answered there with
 * Circlo minimised, a call didn't connect while the microphone wasn't allowed yet). Android opens Circlo when a call is
 * answered there, so once Circlo is in front its page asks, as in the app. An iPhone's lock screen keeps Circlo in the
 * background, where nothing can ask: only what's already allowed counts (offerMicrophoneForCallsNow asks before that).
 */
export async function allowAfterAnsweringOnPhone(kind: Kind): Promise<PermissionAnswer> {
  const now = await SYSTEM[kind].get().catch(() => null);
  if (now?.granted) return 'granted';
  if (now && now.status === 'denied' && !now.canAskAgain) return 'blocked';
  if (!(await inFront(Platform.OS === 'android' ? FRONT_WAIT_MS : 0))) return 'denied';
  return ensure(kind);
}

const OFFERED_KEY: Record<Kind, string> = { microphone: 'circlo.microphone-offered-for-calls', camera: 'circlo.camera-offered-for-calls' };

/**
 * Whether to ask about the microphone (or camera) now, up front (owner 2026-12-04), so a call can be answered from the
 * lock screen the first time: once per install, only while the phone has never been asked. "Not now" isn't asked again
 * here; a call or a voice message still asks when it's needed.
 */
export async function offerForCallsNow(kind: Kind): Promise<boolean> {
  try {
    if (await getItem(OFFERED_KEY[kind])) return false;
    const now = await SYSTEM[kind].get();
    if (now.granted || !now.canAskAgain) return false;
    await setItem(OFFERED_KEY[kind], '1');
    return true;
  } catch {
    return false;
  }
}

/**
 * Asks up front for what calls need (owner 2026-12-04: "it may be that the first call is video"): the microphone, then
 * the camera for video calls. No camera page after a "Not now" to the microphone: no call works without it.
 */
export async function askForCallsUpFront(): Promise<void> {
  if (await offerForCallsNow('microphone')) await ensureMicrophone();
  if (!(await SYSTEM.microphone.get().catch(() => null))?.granted) return;
  if (await offerForCallsNow('camera')) await ensureCamera();
}
