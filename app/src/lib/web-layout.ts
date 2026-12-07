/**
 * The web app's layout by window width (owner 2026-12-07): on tablets and computers a left sidebar beside the 600px
 * column, X style, holding the tabs and the drawer's links; in narrow browsers, the phone layout with its bottom tabs
 * and drawer. The phone apps always have the phone layout.
 */
import { Platform, useWindowDimensions } from 'react-native';

/** Tailwind's md: an iPad held upright and wider. */
export const SIDEBAR_FROM = 768;
/** Tailwind's lg: room for the links' names beside their icons. */
export const SIDEBAR_LABELS_FROM = 1024;

export type SidebarMode = 'none' | 'icons' | 'full';

/** Pure: the sidebar for a window this wide. */
export function sidebarFor(width: number, web: boolean): SidebarMode {
  if (!web || width < SIDEBAR_FROM) return 'none';
  return width < SIDEBAR_LABELS_FROM ? 'icons' : 'full';
}

/** The sidebar for this window, following it as it's resized. */
export function useSidebar(): SidebarMode {
  const { width } = useWindowDimensions();
  return sidebarFor(width, Platform.OS === 'web');
}
