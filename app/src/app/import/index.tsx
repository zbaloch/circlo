import type { Href } from 'expo-router';
import { ScrollView } from 'react-native';

import { NavRow } from '@/components/settings-ui';
import type { IconName } from '@/components/ui/icon';
import { Text } from '@/components/ui/text';

type Page = { icon: IconName; title: string; subtitle: string; href: Href };

/** Every network Circlo imports from, each opening its own page (PLAN.md "Importers"). */
export const IMPORT_PAGES: Page[] = [
  { icon: 'instagram', title: 'Instagram', subtitle: 'Your posts, reels and stories, with their captions and dates.', href: '/import/instagram' },
  { icon: 'facebook', title: 'Facebook', subtitle: 'Your posts, photos, videos and albums, with their dates.', href: '/import/facebook' },
  { icon: 'snapchat', title: 'Snapchat', subtitle: 'Your saved Memories, with their captions and dates.', href: '/import/snapchat' },
];

/** Import, from the side menu (owner 2026-12-05): one place for every network. */
export default function ImportHub() {
  return (
    <ScrollView className="flex-1 bg-surface dark:bg-surface-dark" contentContainerClassName="py-2">
      <Text className="px-4 pb-2 pt-2 text-[15px] leading-5 text-muted dark:text-muted-dark">
        Bring your own photos, videos and posts into Circlo from your download. You choose who sees them, nobody is told, and they keep their dates.
      </Text>
      {IMPORT_PAGES.map((p) => (
        <NavRow key={p.title} icon={p.icon} title={p.title} subtitle={p.subtitle} href={p.href} />
      ))}
    </ScrollView>
  );
}
