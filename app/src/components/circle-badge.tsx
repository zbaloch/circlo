import { Icon, type IconName } from '@/components/ui/icon';
import { View } from 'react-native';

import { audienceIcon } from '@/components/audience-icon';
import type { AddressBook, Audience } from '@/lib/addressbook';
import { circleName, hasStar } from '@/lib/circles';
import { usePalette } from '@/theme/use-palette';

/**
 * Room for a circle's icon, the same width in every row. No tinted disc behind it (impeccable audit 2026-12-11: a
 * pale circle behind every icon or letter read as a template).
 */
function Badge({ small, children }: { small: boolean; children: React.ReactNode }) {
  const box = small ? 'h-8 w-8' : 'h-9 w-9';
  return <View className={`${box} items-center justify-center`}>{children}</View>;
}

/** A circle's icon: a star for Family (circle 1), a plain circle for the others. */
export function CircleBadge({ book, id, small = false }: { book: Pick<AddressBook, 'circleDefs'>; id: number; small?: boolean }) {
  const palette = usePalette();
  const name = circleName(book, id);
  return (
    <Badge small={small}>
      {hasStar(id, name) ? (
        <Icon name="star" size={small ? 18 : 20} color={palette.primary} />
      ) : (
        <Icon name={audienceIcon('circles')} size={small ? 18 : 20} color={palette.muted} />
      )}
    </Badge>
  );
}

/** An audience's icon: a lock for Only me, a globe for Everyone, the circle's (or a group icon for several). */
export function AudienceBadge({ book, audience, small = false }: { book: Pick<AddressBook, 'circleDefs'>; audience: Audience; small?: boolean }) {
  const palette = usePalette();
  if (audience.kind === 'circles' && audience.ids.length === 1) return <CircleBadge book={book} id={audience.ids[0]} small={small} />;
  const icon: IconName = audience.kind === 'onlyMe' ? 'lock-closed' : audience.kind === 'everyone' ? 'globe-outline' : 'people-outline';
  return (
    <Badge small={small}>
      <Icon name={icon} size={small ? 18 : 20} color={palette.muted} />
    </Badge>
  );
}
