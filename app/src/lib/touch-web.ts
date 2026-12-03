import { Platform } from 'react-native';

/**
 * The web app in a phone or tablet browser. There a finger on a list has to scroll the page: a drag-to-move list
 * would stop that (it asks the browser not to scroll so it can follow the finger), so such lists stay plain here.
 */
export function isTouchWeb(): boolean {
  return Platform.OS === 'web' && typeof window !== 'undefined' && !!window.matchMedia?.('(pointer: coarse)').matches;
}
