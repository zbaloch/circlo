import { Redirect, router, useFocusEffect } from 'expo-router';

import { CHAT_ENABLED } from '@/lib/features';
import { useCallback, useMemo, useState } from 'react';
import { FlatList, Pressable, RefreshControl, View } from 'react-native';

import { ActionSheet, type SheetAction } from '@/components/action-sheet';
import { Avatar } from '@/components/avatar';
import { chatMenu } from '@/components/chat-menu';
import { EmptyState } from '@/components/empty-state';
import { LoadFailed } from '@/components/load-failed';
import { RowsSkeleton } from '@/components/ui/skeleton';
import { Fab } from '@/components/fab';
import { Screen } from '@/components/screen';
import { refreshBlocked, useBlocked, visibleConversations } from '@/lib/blocks';
import { mediaWord, memberName, syncMessaging, unreadCount, useConversations, type Conversation } from '@/lib/messaging';
import { sharedPostId } from '@/lib/share-post';
import { useSession } from '@/lib/session';
import { relativeTime } from '@/lib/time';
import { useNow } from '@/lib/use-now';
import { chatTitle } from '@/lib/view-logic';
import { Text } from '@/components/ui/text';

/** Messages inbox (PLAN.md 2A): conversations newest first, with unread counts. */
/** Behind lib/features' CHAT_ENABLED: when chat is switched off, a direct link lands on Home. */
/** A chat's last message in a line: its words, "Shared a post" for a post sent with Send via Chat, or what it is. */
function messagePreview(m: { text: string; media: { type: string }[]; call?: unknown }): string {
  if (!m.call && !m.media.length && sharedPostId(m.text)) return 'Shared a post';
  return m.text || mediaWord(m.media[0]?.type) || 'Photo';
}

export default function MessagesScreenRoute() {
  return CHAT_ENABLED ? <MessagesScreen /> : <Redirect href="/" />;
}

export function MessagesScreen() {
  const now = useNow();
  const session = useSession();
  const account = session.status === 'signedIn' ? session.account : null;
  const blocked = useBlocked();
  const all = useConversations();
  const conversations = useMemo(() => visibleConversations(all, blocked), [all, blocked]);
  // The spinner shows only for a pull. Background refreshes stay silent: switching it on from code makes iOS push the
  // list down by the spinner's height, and it doesn't always come back (a blank band under the header).
  const [pulling, setPulling] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState<string>();
  // A long press on a chat: delete it, or clear or leave a group (owner 2026-12-03).
  const [sheet, setSheet] = useState<SheetAction[] | null>(null);

  const sync = useCallback(async () => {
    if (!account) return;
    try {
      await refreshBlocked().catch(() => undefined);
      await syncMessaging(account);
      setError(undefined);
    } catch {
      setError('Couldn’t check for messages. Pull to try again.');
    } finally {
      setLoaded(true);
    }
  }, [account]);
  const pull = useCallback(async () => {
    setPulling(true);
    await sync();
    setPulling(false);
  }, [sync]);

  useFocusEffect(
    useCallback(() => {
      sync();
      const timer = setInterval(sync, 30_000);
      return () => clearInterval(timer);
    }, [sync]),
  );

  if (!account) return null;
  const title = (c: Conversation) => c.name || chatTitle(c.members.map((u) => memberName(c, u, account)));

  return (
    <Screen>
      <FlatList
        data={conversations}
        keyExtractor={(c) => c.groupId}
        refreshControl={<RefreshControl refreshing={pulling} onRefresh={pull} />}
        ListHeaderComponent={error && conversations.length ? <Text className="px-4 py-2 text-center text-sm text-danger dark:text-danger-dark">{error}</Text> : undefined}
        // Placeholders until the server answers; "No messages" only when it says so, not when it couldn't be reached.
        ListEmptyComponent={
          !loaded ? (
            <RowsSkeleton rows={6} label="Loading chats" />
          ) : error ? (
            <LoadFailed message="Couldn’t load your chats." onRetry={() => void pull()} />
          ) : (
            <View className="h-[520px]">
              <EmptyState title="No messages" body="Only the people in a chat can see it. Start a chat with someone or a group." />
            </View>
          )
        }
        renderItem={({ item }) => {
          const last = item.messages[item.messages.length - 1] ?? item.lastMessage;
          const unread = unreadCount(item);
          return (
            <Pressable
              accessibilityRole="button"
              accessibilityHint="Long press to delete or clear it"
              onPress={() => router.push({ pathname: '/chat/[id]', params: { id: item.groupId } })}
              onLongPress={() => {
                const actions = chatMenu({ conv: item, account, title: title(item) });
                if (actions.length) setSheet(actions);
              }}
              className="flex-row items-center gap-3 border-b border-border px-4 py-3 active:bg-surface-raised dark:border-border-dark dark:active:bg-surface-raised-dark">
              <Avatar id={item.members.length === 1 ? item.members[0] : item.groupId} name={title(item)} uri={item.members.length === 1 ? item.people[item.members[0]]?.avatarUrl : undefined} />
              <View className="flex-1 gap-0.5">
                <View className="flex-row items-center gap-2">
                  <Text numberOfLines={1} className={`flex-1 text-base text-ink dark:text-ink-dark ${unread ? 'font-bold' : 'font-semibold'}`}>
                    {title(item)}
                  </Text>
                  {last ? <Text className="text-sm text-muted dark:text-muted-dark">{relativeTime(last.createdAtMs, now)}</Text> : null}
                </View>
                <Text numberOfLines={1} className={unread ? 'text-ink dark:text-ink-dark' : 'text-muted dark:text-muted-dark'}>
                  {!item.active ? 'You’re no longer in this chat' : last ? `${last.mine ? 'You: ' : ''}${messagePreview(last)}` : 'No messages yet'}
                </Text>
              </View>
              {unread ? (
                <View className="min-w-6 items-center rounded-full bg-primary px-2 py-0.5 dark:bg-primary-dark">
                  <Text className="text-xs font-bold text-on-primary dark:text-on-primary-dark">{unread}</Text>
                </View>
              ) : null}
            </Pressable>
          );
        }}
      />
      <Fab accessibilityLabel="New message" icon="mail-add-outline" onPress={() => router.push('/new-message')} />
      <ActionSheet actions={sheet} onClose={() => setSheet(null)} />
    </Screen>
  );
}
