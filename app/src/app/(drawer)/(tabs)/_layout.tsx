import { Tabs } from 'expo-router';
import { View } from 'react-native';

import { MiniPlayer } from '@/components/podcast-player';
import { SearchButton } from '@/components/search-button';
import { DrawerAvatarButton, HeaderBar } from '@/components/ui/header';
import { TabBar } from '@/components/ui/tab-bar';
import { ALL_TABS, TABS, useTabDots } from '@/lib/tabs';
import { useConnectionsSync } from '@/lib/use-connections';
import { useSidebar } from '@/lib/web-layout';

/** Bottom tab bar with icons only (PLAN.md 2A). Labels exist for screen readers. Same on iOS and Android. */
export default function TabLayout() {
  useConnectionsSync();
  const dots = useTabDots();
  // Wide screens on the web have the tabs in the sidebar instead (lib/web-layout).
  const sidebar = useSidebar() !== 'none';
  return (
    <Tabs
      // A podcast that's playing shows above the tabs, with pause and stop (owner 2026-12-04).
      tabBar={(props) => (
        <View>
          <MiniPlayer />
          {sidebar ? null : <TabBar {...props} tabs={TABS} dots={dots} />}
        </View>
      )}
      screenOptions={{
        header: ({ options }) => (
          <HeaderBar
            title={options.title}
            left={sidebar ? undefined : <DrawerAvatarButton />}
            right={
              <>
                {options.headerRight?.({ canGoBack: false })}
                <SearchButton />
              </>
            }
          />
        ),
      }}>
      {ALL_TABS.map((t) => (
        <Tabs.Screen
          key={t.name}
          name={t.name}
          options={{
            title: t.label,
            // Home draws its own header so it can hide on scroll (PLAN.md 2A).
            ...(t.name === 'index' ? { headerShown: false } : {}),
          }}
        />
      ))}
    </Tabs>
  );
}
