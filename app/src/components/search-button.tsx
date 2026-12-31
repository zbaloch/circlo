import { router } from 'expo-router';

import { IconButton } from '@/components/icon-button';
import { Icon } from '@/components/ui/icon';
import { useSidebar } from '@/lib/web-layout';
import { usePalette } from '@/theme/use-palette';

/**
 * Search, at the top right of the tabs on phones and in narrow browsers (owner 2026-12-31). Beside the web app's
 * sidebar, which has a Search link, there's no button.
 */
export function SearchButton() {
  const palette = usePalette();
  if (useSidebar() !== 'none') return null;
  return (
    <IconButton accessibilityLabel="Search" onPress={() => router.push('/search')}>
      <Icon name="search" size={24} color={palette.ink} />
    </IconButton>
  );
}
