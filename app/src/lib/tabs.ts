/** The tabs (PLAN.md 2A): at the bottom on phones, in the sidebar on wide screens on the web (lib/web-layout). */
import type { TabSpec } from '@/components/ui/tab-bar';
import { useActivity } from '@/lib/activity';
import { hasUnreadChats, useBlocked } from '@/lib/blocks';
import { CHAT_ENABLED } from '@/lib/features';
import { useConversations } from '@/lib/messaging';
import { useHasUnseenRequests } from '@/lib/use-connections';

export const ALL_TABS: TabSpec[] = [
  { name: 'index', label: 'Home', icon: 'home-outline', iconActive: 'home' },
  { name: 'search', label: 'People', icon: 'people-outline', iconActive: 'people' },
  { name: 'notifications', label: 'Notifications', icon: 'notifications-outline', iconActive: 'notifications' },
  { name: 'messages', label: 'Messages', icon: 'mail-outline', iconActive: 'mail' },
];

/** Pure: the tabs shown. Messages only while chat is enabled (lib/features). */
export function visibleTabs(chat: boolean): TabSpec[] {
  return chat ? ALL_TABS : ALL_TABS.filter((t) => t.name !== 'messages');
}

export const TABS = visibleTabs(CHAT_ENABLED);

/** The tabs with something new: a connection request or activity, an unread chat. */
export function useTabDots(): Partial<Record<string, boolean>> {
  const unseenRequests = useHasUnseenRequests();
  const activity = useActivity();
  const unreadChats = hasUnreadChats(useConversations(), useBlocked());
  return { notifications: unseenRequests || activity.unseen > 0, messages: unreadChats };
}
