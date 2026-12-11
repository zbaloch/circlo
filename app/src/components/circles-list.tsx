import { router } from 'expo-router';
import { Pressable, View } from 'react-native';

import { AudienceBadge, CircleBadge } from '@/components/circle-badge';
import { Icon } from '@/components/ui/icon';
import { Text } from '@/components/ui/text';
import { MAX_CIRCLES, type AddressBook } from '@/lib/addressbook';
import { circleDefs, membersOf, nextCircleId, ONLY_ME, ONLY_ME_NOTE, ONLY_ME_TITLE, TO_EVERYONE } from '@/lib/circles';
import { usePalette } from '@/theme/use-palette';

const people = (n: number) => `${n} ${n === 1 ? 'person' : 'people'}`;

/**
 * Your circles: Only me and Everyone, then the circles you made (up to 10), each opening its screen, and New circle.
 * Shown in the People tab's Circles section and on the My Circles screen. Only you ever see circle names and who is in
 * them.
 */
export function CirclesList({ book }: { book: AddressBook }) {
  const palette = usePalette();
  const canAdd = nextCircleId(book) !== null;
  // Plain rows with a line between them, not a stack of bordered cards (impeccable audit 2026-12-11).
  const row = 'flex-row items-center gap-3 border-b border-border py-3.5 dark:border-border-dark';
  return (
    <View>
      <Text className="pb-2 text-muted dark:text-muted-dark">
        Posts to a circle are seen only by the people in it. Put someone in as many circles as you like; changes are
        silent: nobody is told, and Circlo can’t see them either.
      </Text>
      <View className={row}>
        <AudienceBadge book={book} audience={ONLY_ME} />
        <View className="flex-1">
          <Text className="text-base font-bold text-ink dark:text-ink-dark">{ONLY_ME_TITLE}</Text>
          <Text className="text-muted dark:text-muted-dark">{ONLY_ME_NOTE}</Text>
        </View>
      </View>
      <View className={row}>
        <AudienceBadge book={book} audience={TO_EVERYONE} />
        <View className="flex-1">
          <Text className="text-base font-bold text-ink dark:text-ink-dark">Everyone</Text>
          <Text className="text-muted dark:text-muted-dark">All your people · {people(Object.values(book.contacts).filter((c) => c.status === 'accepted').length)}</Text>
        </View>
      </View>
      <Text className="pb-1 pt-6 text-xs font-semibold uppercase text-muted dark:text-muted-dark">Your circles</Text>
      {circleDefs(book).map((c) => (
        <Pressable
          key={c.id}
          accessibilityRole="button"
          accessibilityLabel={`${c.name}, ${people(membersOf(book, c.id).length)}`}
          onPress={() => router.push({ pathname: '/circle/[n]', params: { n: String(c.id) } })}
          className={`${row} active:opacity-60`}>
          <CircleBadge book={book} id={c.id} />
          <View className="flex-1">
            <Text className="text-base font-bold text-ink dark:text-ink-dark">{c.name}</Text>
            <Text className="text-muted dark:text-muted-dark">{people(membersOf(book, c.id).length)} · only they see posts to it</Text>
          </View>
          <Icon name="chevron-forward" size={20} color={palette.muted} />
        </Pressable>
      ))}
      {canAdd ? (
        <Pressable
          accessibilityRole="button"
          onPress={() => router.push({ pathname: '/circle/[n]', params: { n: 'new' } })}
          className="flex-row items-center gap-3 py-3.5 active:opacity-60">
          <View className="h-9 w-9 items-center justify-center">
            <Icon name="add" size={22} color={palette.primary} />
          </View>
          <Text className="text-base font-bold text-primary dark:text-primary-dark">New circle</Text>
        </Pressable>
      ) : (
        <Text className="pt-3 text-muted dark:text-muted-dark">You can have up to {MAX_CIRCLES} circles.</Text>
      )}
    </View>
  );
}
