import { getRecordingPermissionsAsync, requestRecordingPermissionsAsync } from 'expo-audio';
import { router } from 'expo-router';

/**
 * The microphone, for voice messages (owner 2026-12-01: explain first, like notifications). The system asks only once,
 * so Circlo's own page (/enable-microphone) explains why before it does; the system popup follows only a "yes" there.
 *
 * - `granted`: record.
 * - `denied`: not now (the page's "Not now", or the popup's "Don't allow").
 * - `blocked`: turned off for Circlo in Settings; the system won't ask again.
 */
export type MicrophoneAnswer = 'granted' | 'denied' | 'blocked';

let pending: ((granted: boolean) => void) | null = null;

/** Whether recording may start, asking on Circlo's page first when the system hasn't been asked yet. */
export async function ensureMicrophone(): Promise<MicrophoneAnswer> {
  const now = await getRecordingPermissionsAsync().catch(() => null);
  if (now?.granted) return 'granted';
  if (now && now.status === 'denied' && !now.canAskAgain) return 'blocked';
  return new Promise((resolve) => {
    pending?.(false);
    pending = (granted) => resolve(granted ? 'granted' : 'denied');
    router.push('/enable-microphone');
  });
}

/** The page's answer: a "yes" asks the system now. Returns whether the microphone may be used. */
export async function answerMicrophone(allow: boolean): Promise<boolean> {
  const granted = allow ? ((await requestRecordingPermissionsAsync().catch(() => null))?.granted ?? false) : false;
  settleMicrophone(granted);
  return granted;
}

/** Ends a pending ask (the page closed without an answer counts as "Not now"). */
export function settleMicrophone(granted = false): void {
  const resolve = pending;
  pending = null;
  resolve?.(granted);
}
