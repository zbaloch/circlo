import { Icon } from '@/components/ui/icon';
import { Modal, Pressable, View } from 'react-native';

import { AudienceBadge, CircleBadge } from './circle-badge';
import type { AddressBook, Audience } from '@/lib/addressbook';
import { audienceSize, circleDefs, membersOf, ONLY_ME, ONLY_ME_NOTE, ONLY_ME_TITLE, TO_EVERYONE } from '@/lib/circles';
import { usePalette } from '@/theme/use-palette';
import { Text } from '@/components/ui/text';

const people = (n: number) => `${n} ${n === 1 ? 'person' : 'people'}`;

export function audienceLine(book: AddressBook, audience: Audience): string {
  if (audience.kind === 'onlyMe') return ONLY_ME_NOTE;
  if (audience.kind === 'everyone') return `All your people · ${people(audienceSize(book, audience))}`;
  return `Only people in ${audience.ids.length === 1 ? 'this circle' : 'these circles'} · ${people(audienceSize(book, audience))}`;
}

/** The sheet's frame: a dimmed backdrop and a rounded bottom panel. */
export function Sheet({ visible, onClose, title, children }: { visible: boolean; onClose: () => void; title: string; children: React.ReactNode }) {
  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      {/* The whole window dims (on a wide screen too); the panel sits in the app's column. */}
      <View className="flex-1 bg-black/40">
        <Pressable accessibilityLabel="Close" className="flex-1" onPress={onClose} />
        <View className="max-h-[80%] rounded-t-3xl bg-surface web:w-full web:max-w-[600px] web:self-center pb-6 dark:bg-surface-dark">
          <View className="items-center py-3">
            <View className="h-1 w-10 rounded-full bg-border dark:bg-border-dark" />
          </View>
          <Text className="px-5 pb-2 text-xl font-bold text-ink dark:text-ink-dark">{title}</Text>
          {children}
        </View>
      </View>
    </Modal>
  );
}

/** One tappable row: a badge, a title, a line under it, and a radio or checkbox mark. */
export function ChoiceRow({ badge, title, line, checked, multi = false, locked = false, onPress }: {
  badge: React.ReactNode;
  title: string;
  line?: string;
  checked: boolean;
  multi?: boolean;
  /** Always on and can't be changed (Everyone, for a friend). */
  locked?: boolean;
  onPress?: () => void;
}) {
  const palette = usePalette();
  return (
    <Pressable
      accessibilityRole={multi ? 'checkbox' : 'radio'}
      accessibilityState={multi ? { checked, disabled: locked } : { selected: checked, disabled: locked }}
      disabled={locked}
      onPress={onPress}
      className="flex-row items-center gap-3 px-5 py-3 active:bg-surface-raised dark:active:bg-surface-raised-dark">
      {badge}
      <View className="flex-1">
        <Text className="text-base font-semibold text-ink dark:text-ink-dark">{title}</Text>
        {line ? <Text className="text-sm text-muted dark:text-muted-dark">{line}</Text> : null}
      </View>
      {locked ? (
        <Icon name="lock-closed" size={18} color={palette.muted} />
      ) : multi ? (
        <Icon name={checked ? 'checkbox' : 'square-outline'} size={22} color={checked ? palette.primary : palette.muted} />
      ) : checked ? (
        <Icon name="checkmark-circle" size={22} color={palette.primary} />
      ) : null}
    </Pressable>
  );
}

/**
 * Who can see a post (PLAN.md 2A): Only me, Everyone, or any of my circles together. Step 2 of compose shows it with
 * nothing chosen, so the author picks an audience for every post. Author-only: readers never see any of this, and the
 * server can't tell one audience from another.
 */
export function AudiencePicker({ book, selected, onChange }: {
  book: AddressBook;
  selected: Audience | null;
  onChange: (audience: Audience | null) => void;
}) {
  const ids = selected?.kind === 'circles' ? selected.ids : [];
  const toggle = (id: number) => {
    const next = ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id].sort((a, b) => a - b);
    onChange(next.length ? { kind: 'circles', ids: next } : null);
  };
  const circles = circleDefs(book);
  const palette = usePalette();
  return (
    <>
      <ChoiceRow
        badge={<AudienceBadge book={book} audience={ONLY_ME} />}
        title={ONLY_ME_TITLE}
        line={ONLY_ME_NOTE}
        checked={selected?.kind === 'onlyMe'}
        onPress={() => onChange(ONLY_ME)}
      />
      <ChoiceRow
        badge={<AudienceBadge book={book} audience={TO_EVERYONE} />}
        title="Everyone"
        line={audienceLine(book, TO_EVERYONE)}
        checked={selected?.kind === 'everyone'}
        onPress={() => onChange(TO_EVERYONE)}
      />
      {circles.length ? (
        <Text className="px-5 pb-1 pt-4 text-xs font-semibold uppercase text-muted dark:text-muted-dark">
          Circles · pick one or more
        </Text>
      ) : null}
      {circles.map((c) => (
        <ChoiceRow
          key={c.id}
          multi
          badge={<CircleBadge book={book} id={c.id} />}
          title={c.name}
          line={people(membersOf(book, c.id).length)}
          checked={ids.includes(c.id)}
          onPress={() => toggle(c.id)}
        />
      ))}
      {ids.length > 0 ? (
        // Replies are seen by the writer's connections and people in exactly the same circles as them (owner 2026-12-11).
        <View className="flex-row items-center gap-2 px-5 pt-3">
          <Icon name="chatbubble-outline" size={16} color={palette.muted} />
          <Text className="flex-1 text-sm text-muted dark:text-muted-dark">
            Replies are seen by you, by the writer’s own connections, and by people you’ve put in exactly the same circles as the writer.
          </Text>
        </View>
      ) : null}
    </>
  );
}
