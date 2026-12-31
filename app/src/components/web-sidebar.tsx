import { router, usePathname, type Href } from 'expo-router';
import { useEffect, useState } from 'react';
import { Pressable, ScrollView, View } from 'react-native';

import { Avatar } from '@/components/avatar';
import { DRAWER_ITEMS } from '@/components/app-drawer';
import { CircloSymbol, CircloWordmark } from '@/components/circlo-mark';
import { Icon, type IconName } from '@/components/ui/icon';
import { Text } from '@/components/ui/text';
import { confirmLogOut } from '@/lib/log-out';
import { useMe } from '@/lib/me';
import { readingHasNew } from '@/lib/reading';
import { useSession } from '@/lib/session';
import { TABS, useTabDots } from '@/lib/tabs';
import type { SidebarMode } from '@/lib/web-layout';
import { usePalette } from '@/theme/use-palette';

/** A tab's address: Home is the root. */
export function sidebarHref(tab: string): string {
  return tab === 'index' ? '/' : `/${tab}`;
}

/** After the tabs (owner 2026-12-31); on phones it's the magnifier at the top right instead (SearchButton). */
const SEARCH = { label: 'Search', icon: 'search', iconActive: 'search', href: '/search', tab: false, dot: false } as const;

/**
 * Whether a root stack screen (its route name, such as "todos/index") is one of the drawer's pages, which the sidebar
 * links to. Beside the sidebar they're top-level pages, with no back arrow (owner 2026-12-07).
 */
export function isSidebarPage(routeName: string): boolean {
  const path = `/${routeName.replace(/\/?index$/, '')}`;
  return path === SEARCH.href || DRAWER_ITEMS.some((i) => String(i.href) === path);
}

const ACCOUNT_MENU_ID = 'circlo-account-menu';

/**
 * Me at the bottom of the sidebar; clicking opens a small menu above with Log out, as on X (owner 2026-12-08).
 * A click anywhere else or Escape closes it.
 */
function AccountMenu({ mode, name, handle, userId, avatarUrl, onLogOut }: { mode: SidebarMode; name: string; handle: string; userId?: string; avatarUrl?: string; onLogOut: () => void }) {
  const palette = usePalette();
  const [open, setOpen] = useState(false);
  const full = mode === 'full';
  useEffect(() => {
    if (!open || typeof document === 'undefined') return;
    const close = (e: Event) => {
      if (e instanceof KeyboardEvent ? e.key === 'Escape' : !document.getElementById(ACCOUNT_MENU_ID)?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('pointerdown', close);
    document.addEventListener('keydown', close);
    return () => {
      document.removeEventListener('pointerdown', close);
      document.removeEventListener('keydown', close);
    };
  }, [open]);
  return (
    <View nativeID={ACCOUNT_MENU_ID} className="z-10 pt-2">
      {open ? (
        <View className="absolute bottom-full left-0 mb-1 min-w-[240px] rounded-2xl border border-border bg-surface py-2 shadow-lg dark:border-border-dark dark:bg-surface-dark">
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`Log out @${handle}`}
            onPress={() => {
              setOpen(false);
              onLogOut();
            }}
            className="px-4 py-3 hover:bg-surface-raised active:opacity-60 dark:hover:bg-surface-raised-dark">
            <Text className="text-[15px] font-bold text-ink dark:text-ink-dark">Log out @{handle}</Text>
          </Pressable>
        </View>
      ) : null}
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Account menu"
        accessibilityState={{ expanded: open }}
        onPress={() => setOpen((o) => !o)}
        className={`flex-row items-center gap-3 rounded-full p-2 hover:bg-surface-raised active:opacity-70 dark:hover:bg-surface-raised-dark ${full ? '' : 'self-center'}`}>
        <Avatar size="sm" id={userId} name={name} uri={avatarUrl} />
        {full ? (
          <>
            <View className="flex-1">
              <Text numberOfLines={1} className="text-[15px] font-bold text-ink dark:text-ink-dark">{name}</Text>
              <Text numberOfLines={1} className="text-[15px] text-muted dark:text-muted-dark">@{handle}</Text>
            </View>
            <Icon name="ellipsis-horizontal" size={18} color={palette.ink} />
          </>
        ) : null}
      </Pressable>
    </View>
  );
}

type Link = { label: string; icon: IconName; iconActive: IconName; href: string; tab: boolean; dot: boolean };

/** Goes to a page from the sidebar: closes the screens above the tabs first, so Back leads home, as on X. */
function go(link: Link, path: string) {
  if (path === link.href) return;
  if (router.canDismiss()) router.dismissAll();
  if (link.tab) router.navigate(link.href as Href);
  else router.push(link.href as Href);
}

function SidebarLink({ link, mode, current, path }: { link: Link; mode: SidebarMode; current: boolean; path: string }) {
  const palette = usePalette();
  return (
    <Pressable
      accessibilityRole="link"
      accessibilityLabel={link.dot ? `${link.label}, new` : link.label}
      accessibilityState={{ selected: current }}
      onPress={() => go(link, path)}
      className={`flex-row items-center gap-4 rounded-full px-3 py-2.5 hover:bg-surface-raised active:opacity-70 dark:hover:bg-surface-raised-dark ${mode === 'full' ? 'self-start pr-5' : 'self-center'}`}>
      <View>
        <Icon name={current ? link.iconActive : link.icon} size={26} color={palette.ink} />
        {link.dot ? (
          <View className="absolute -right-0.5 top-0 h-3 w-3 rounded-full border-2 border-surface bg-primary dark:border-surface-dark dark:bg-primary-dark" />
        ) : null}
      </View>
      {mode === 'full' ? (
        <Text numberOfLines={1} className={`text-[19px] text-ink dark:text-ink-dark ${current ? 'font-bold' : ''}`}>
          {link.label}
        </Text>
      ) : null}
    </Pressable>
  );
}

/**
 * The web app's left sidebar on wide screens (owner 2026-12-07, lib/web-layout): the logo, the tabs, the drawer's
 * links, the Post button, and me at the bottom, with Log out in my menu, as on X. Names beside the icons (280px) from lg; icons alone
 * (named for screen readers) between md and lg. It takes the place of the bottom tabs and the drawer.
 */
export function WebSidebar({ mode }: { mode: Exclude<SidebarMode, 'none'> }) {
  const palette = usePalette();
  const path = usePathname();
  const session = useSession();
  const account = session.status === 'signedIn' ? session.account : null;
  const me = useMe();
  const dots = useTabDots();
  const [readingNew, setReadingNew] = useState(false);
  useEffect(() => {
    if (!account) return;
    readingHasNew().then(setReadingNew, () => {});
  }, [account, path]);
  const name = me?.name || account?.handle || '';
  const full = mode === 'full';

  const links: Link[] = [
    ...TABS.map((t) => ({ label: t.label, icon: t.icon, iconActive: t.iconActive, href: sidebarHref(t.name), tab: true, dot: !!dots[t.name] })),
    SEARCH,
    ...DRAWER_ITEMS.map((i) => ({ label: i.label, icon: i.icon, iconActive: i.icon, href: String(i.href), tab: false, dot: i.dot === 'reading' && readingNew })),
  ];
  const isCurrent = (l: Link) => (l.href === '/' ? path === '/' : path === l.href || path.startsWith(`${l.href}/`));

  return (
    <View testID="web-sidebar" className={`z-10 h-full shrink-0 py-2 ${full ? 'w-[280px] px-3' : 'w-[88px] items-center'}`}>
      <ScrollView className="flex-1" contentContainerClassName={`gap-0.5 pb-4 ${full ? '' : 'items-center'}`}>
        <View className={`h-[52px] justify-center ${full ? 'px-3' : 'items-center'}`}>{full ? <CircloWordmark height={26} /> : <CircloSymbol />}</View>
        {links.map((l) => (
          <SidebarLink key={l.href} link={l} mode={mode} current={isCurrent(l)} path={path} />
        ))}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Post"
          onPress={() => router.push('/compose')}
          className={`mt-2 items-center justify-center rounded-full bg-primary active:bg-primary-pressed dark:bg-primary-dark dark:active:bg-primary-pressed-dark ${full ? 'h-[52px] w-full' : 'h-[52px] w-[52px]'}`}>
          {full ? (
            <Text className="text-[17px] font-bold text-on-primary dark:text-on-primary-dark">Post</Text>
          ) : (
            <Icon name="add" size={28} color={palette.onPrimary} />
          )}
        </Pressable>
      </ScrollView>
      <AccountMenu mode={mode} name={name} handle={account?.handle ?? ''} userId={account?.userId} avatarUrl={me?.avatarUrl ?? undefined} onLogOut={() => confirmLogOut(session.signOut)} />
    </View>
  );
}
