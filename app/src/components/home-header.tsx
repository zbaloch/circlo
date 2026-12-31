import { View } from 'react-native';
import { Text } from '@/components/ui/text';
import { useSidebar } from '@/lib/web-layout';
import { SafeAreaView } from 'react-native-safe-area-context';

import { CircloWordmark } from './circlo-mark';
import { SearchButton } from './search-button';
import { DrawerAvatarButton } from './ui/header';

/**
 * Home header: your avatar (opens the drawer) on the left, the Circlo wordmark centred, Search on the right. Beside the web app's sidebar,
 * which has the logo and the menu (lib/web-layout), it says Home, like the other tabs' headers.
 * `spacer`: only its size, for the invisible copy above the first post, with no buttons to land on with a keyboard.
 */
export function HomeHeader({ spacer = false }: { spacer?: boolean } = {}) {
  const sidebar = useSidebar() !== 'none';
  if (sidebar) {
    return (
      <View className="h-[53px] flex-row items-center border-b border-border bg-surface px-4 dark:border-border-dark dark:bg-surface-dark">
        <Text accessibilityRole="header" className="text-[19px] font-bold text-ink dark:text-ink-dark">
          Home
        </Text>
      </View>
    );
  }
  return (
    <SafeAreaView edges={['top']} className="border-b border-border bg-surface dark:border-border-dark dark:bg-surface-dark">
      <View className="h-[53px] flex-row items-center px-2">
        <View className="w-10 items-center">
          {spacer ? null : <DrawerAvatarButton />}
        </View>
        <View className="flex-1 items-center">
          <CircloWordmark height={24} />
        </View>
        <View className="w-10 items-center">
          {spacer ? null : <SearchButton />}
        </View>
      </View>
    </SafeAreaView>
  );
}
