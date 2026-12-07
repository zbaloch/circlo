import { showAlert } from '@/lib/dialog';

/** Log out asks first (owner 2026-12-07), from the drawer and the web app's sidebar alike. */
export function confirmLogOut(signOut: () => Promise<void>): void {
  showAlert('Log out of Circlo?', 'You can log back in any time.', [
    { text: 'Cancel', style: 'cancel' },
    { text: 'Log out', style: 'destructive', onPress: () => void signOut() },
  ]);
}
