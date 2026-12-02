import { getRecordingPermissionsAsync, requestRecordingPermissionsAsync } from 'expo-audio';
import { Camera } from 'expo-camera';
import { router } from 'expo-router';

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

/**
 * Whether the microphone (or camera) is already allowed, without asking: a call answered on the phone's own call screen
 * (perhaps locked) can't show Circlo's page.
 */
export async function allowedAlready(kind: Kind): Promise<boolean> {
  return (await SYSTEM[kind].get().catch(() => null))?.granted ?? false;
}
