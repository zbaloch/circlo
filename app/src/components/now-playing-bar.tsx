import { usePathname } from 'expo-router';
import { useKeyboardState } from 'react-native-keyboard-controller';
import { SafeAreaView } from 'react-native-safe-area-context';

import { MiniPlayer, nowPlayingBarOn } from '@/components/podcast-player';
import { usePodcastPlayer } from '@/lib/podcast-player';

/**
 * Whether the app-wide bar is showing now (for screens that would otherwise keep clear of the phone's bottom edge). Not
 * while the keyboard is up: a screen with a box at the bottom (Todos, the Rolodex) then sits right on the keyboard.
 */
export function useNowPlayingBar(): boolean {
  const pathname = usePathname();
  const episode = usePodcastPlayer().episode;
  const typing = useKeyboardState((k) => k.isVisible);
  return !!episode && !typing && nowPlayingBarOn(pathname) && pathname !== `/feeds/${episode.articleId}`;
}

/** The playing episode's bar under every screen that has no bottom of its own (see nowPlayingBarOn). */
export function NowPlayingBar() {
  const shown = useNowPlayingBar();
  const pathname = usePathname();
  if (!shown) return null;
  return (
    <SafeAreaView edges={['bottom']} className="bg-surface dark:bg-surface-dark">
      <MiniPlayer hideFor={pathname.startsWith('/feeds/') ? pathname.slice('/feeds/'.length) : undefined} />
    </SafeAreaView>
  );
}
