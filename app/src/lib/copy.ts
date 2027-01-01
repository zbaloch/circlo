import * as Clipboard from 'expo-clipboard';

import { showToast } from './toast';

/** Copies something somebody wrote, as they wrote it, and says so (owner 2027-01-01: the phone apps had no way to). */
export async function copyText(text: string): Promise<void> {
  try {
    await Clipboard.setStringAsync(text);
    showToast('Copied');
  } catch {
    showToast('Couldn’t copy it. Try again.');
  }
}

/** The menus' first entry for anything with words in it; none for a photo, voice message or call. */
export function copyAction(text: string | null | undefined): { text: string; onPress: () => void }[] {
  return text?.trim() ? [{ text: 'Copy text', onPress: () => void copyText(text) }] : [];
}
