import type { ReactNode } from 'react';
import { View } from 'react-native';

import { WebSidebar } from '@/components/web-sidebar';
import { useSession } from '@/lib/session';
import { useSidebar, type SidebarMode } from '@/lib/web-layout';
import { COLUMN_ID, FRAME_ID } from '@/lib/wheel';
import { useWideScroll } from '@/lib/wide-scroll';

/**
 * The web app's width: the column, about as wide as X's timeline, and on wide screens the sidebar beside it
 * (lib/web-layout), together centred and never wider than the two (owner 2026-12-07: like X and Instagram, not the
 * whole width of a 2K or 4K screen). Every width class is `web:`-only, so on phones this is a plain full-screen view.
 */
export const ROW_CLASS: Record<SidebarMode, string> = {
  none: 'flex-1 flex-row web:w-full web:max-w-[600px] web:self-center',
  icons: 'flex-1 flex-row web:w-full web:max-w-[688px] web:self-center',
  full: 'flex-1 flex-row web:w-full web:max-w-[880px] web:self-center',
};

/** The column, with a hairline on each side. It clips on the web: the closed drawer waits just past its left edge, which on a phone is the screen's edge. */
export const COLUMN_CLASS = 'flex-1 bg-surface dark:bg-surface-dark web:overflow-hidden web:border-x web:border-border web:dark:border-border-dark';

export function AppFrame({ children }: { children: ReactNode }) {
  const wide = useSidebar();
  const sidebar = useSession().status === 'signedIn' ? wide : 'none';
  // Beside the sidebar: no scrollbar in the middle of the screen, and the wheel scrolls the column from anywhere.
  useWideScroll(sidebar !== 'none');
  // One tree whatever the width, so resizing the window never restarts the app's navigation.
  return (
    <View nativeID={FRAME_ID} className="flex-1 bg-surface dark:bg-surface-dark">
      <View className={ROW_CLASS[sidebar]}>
        {sidebar === 'none' ? null : <WebSidebar mode={sidebar} />}
        <View nativeID={COLUMN_ID} className={COLUMN_CLASS}>
          {children}
        </View>
      </View>
    </View>
  );
}
