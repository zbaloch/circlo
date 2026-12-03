import { Icon } from '@/components/ui/icon';
import { Redirect, router, useFocusEffect, useLocalSearchParams } from 'expo-router';

import { CHAT_ENABLED } from '@/lib/features';
import { useCallback, useState } from 'react';
import { FlatList, Pressable, View } from 'react-native';

import { ApiError } from '@/api/client';
import { Avatar } from '@/components/avatar';
import { Button, ErrorText } from '@/components/form';
import { authorName } from '@/components/post-actions';
import { loadAddressBook, type AddressBook } from '@/lib/addressbook';
import { addPeople, startChat } from '@/lib/messaging';
import { useSession } from '@/lib/session';
import { usePalette } from '@/theme/use-palette';
import { Text } from '@/components/ui/text';

/**
 * Pick friends for a new chat, or (with `group`) people to add to an existing one. A group chat is people from one of
 * my circles (owner 2026-12-03): once someone is picked, or in a group I'm adding to, only people who share one of my
 * circles with all of them can be picked. A 1:1 chat is with anyone.
 */
/** Chat is hidden for now (lib/features): a direct link lands on Home. */
export default function NewMessageScreenRoute() {
  return CHAT_ENABLED ? <NewMessageScreen /> : <Redirect href="/" />;
}

export function NewMessageScreen() {
  const { group, exclude } = useLocalSearchParams<{ group?: string; exclude?: string }>();
  const session = useSession();
  const account = session.status === 'signedIn' ? session.account : null;
  const palette = usePalette();
  const [book, setBook] = useState<AddressBook | null>(null);
  const [picked, setPicked] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();

  // Drawer screens stay mounted between visits: reload people (someone may have connected since) and start fresh.
  useFocusEffect(
    useCallback(() => {
      setPicked([]);
      setError(undefined);
      setBusy(false);
      if (account) loadAddressBook(account).then(setBook, () => {});
    }, [account]),
  );

  if (!account) return null;
  const skip = new Set((exclude ?? '').split(',').filter(Boolean));
  const friends = Object.entries(book?.contacts ?? {})
    .filter(([id, c]) => !skip.has(id) && c.status === 'accepted')
    .map(([id]) => id)
    .sort((a, b) => authorName(account, book, a).name.localeCompare(authorName(account, book, b).name));
  const circlesOf = (id: string) => book?.contacts[id]?.circles ?? [];
  // My circles that everyone in the chat so far (already in the group, and picked) is in; null: nobody yet.
  const together = [...(group ? [...skip] : []), ...picked];
  const shared = together.length ? together.map(circlesOf).reduce((a, b) => a.filter((c) => b.includes(c))) : null;
  const canPick = (id: string) => shared === null || circlesOf(id).some((c) => shared.includes(c));

  const go = async () => {
    setBusy(true);
    setError(undefined);
    try {
      if (group) {
        await addPeople(account, group, picked);
        router.back();
      } else {
        const id = await startChat(account, picked);
        router.replace({ pathname: '/chat/[id]', params: { id } });
      }
    } catch (e) {
      setError(
        e instanceof ApiError && e.code === 'not_one_circle'
          ? 'Everyone in a group chat needs to be in one of your circles together.'
          : e instanceof Error
            ? e.message
            : 'Something went wrong.',
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <View className="flex-1 bg-surface dark:bg-surface-dark">
      <FlatList
        data={friends}
        keyExtractor={(id) => id}
        ListEmptyComponent={<Text className="p-6 text-center text-muted dark:text-muted-dark">Add people first to message them.</Text>}
        ListHeaderComponent={
          shared !== null && friends.length ? (
            <Text className="border-b border-border px-4 py-3 text-sm text-muted dark:border-border-dark dark:text-muted-dark">
              A group chat is people from one of your circles.
            </Text>
          ) : undefined
        }
        renderItem={({ item }) => {
          const on = picked.includes(item);
          const off = !on && !canPick(item);
          const { name, handle } = authorName(account, book, item);
          return (
            <Pressable
              accessibilityRole="checkbox"
              accessibilityLabel={name}
              accessibilityState={{ checked: on, disabled: off }}
              disabled={off}
              onPress={() => setPicked(on ? picked.filter((x) => x !== item) : [...picked, item])}
              className={`flex-row items-center gap-3 border-b border-border px-4 py-3 dark:border-border-dark ${off ? 'opacity-40' : ''}`}>
              <Avatar id={item} name={name} uri={book?.contacts[item]?.avatarUrl} />
              <View className="flex-1">
                <Text className="text-base font-semibold text-ink dark:text-ink-dark">{name}</Text>
                {handle ? <Text className="text-muted dark:text-muted-dark">@{handle}</Text> : null}
              </View>
              <Icon name={on ? 'checkmark-circle' : 'ellipse-outline'} size={24} color={on ? palette.primary : palette.muted} />
            </Pressable>
          );
        }}
      />
      <View className="gap-2 border-t border-border p-4 dark:border-border-dark">
        <ErrorText>{error}</ErrorText>
        <Button label={group ? `Add ${picked.length || ''}`.trim() : picked.length > 1 ? 'Start group chat' : 'Start chat'} disabled={!picked.length} loading={busy} onPress={go} />
      </View>
    </View>
  );
}
