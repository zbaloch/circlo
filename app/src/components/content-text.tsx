import * as Linking from 'expo-linking';
import { router, type Href } from 'expo-router';
import { View } from 'react-native';

import { Text } from '@/components/ui/text';
import { runs, type Run } from '@/lib/script';
import { appPath } from '@/lib/share-post';
import { linkParts } from '@/lib/view-logic';

/** Pure: the classes for one run: right-aligned when right to left. Exported for tests. */
export function runClass(className: string, run: Run): string {
  return run.dir === 'rtl' ? `${className} text-right` : className;
}

/** A link opens in Circlo when it's to one of its own screens (a shared post), else in the browser. */
function openUrl(url: string) {
  const path = appPath(url);
  if (path) router.push(path as Href);
  else void Linking.openURL(url);
}

/**
 * What people wrote (posts, replies, messages, bios), each paragraph in its own direction (lib/script): a Sindhi verse
 * right-aligned, English as before. Latin, Greek and Cyrillic are in Inter; any other script in the phone's own fonts.
 * Links are tappable and underlined, in the brand colour, or in `linkClassName` where the background is the brand colour
 * (my own chat bubbles: owner 2026-12-02, the links there were invisible).
 */
export function ContentText({ text, className, links = true, numberOfLines, linkClassName = 'text-primary dark:text-primary-dark', selectable }: {
  text: string;
  className: string;
  links?: boolean;
  numberOfLines?: number;
  linkClassName?: string;
  /** Press and hold selects it on phones (an iPhone offers Copy for the paragraph). Not inside something with its own long press. */
  selectable?: boolean;
}) {
  const parts = runs(text);
  // A paragraph ending in a blank line keeps it: a trailing line break alone draws nothing, so add a zero-width space.
  const body = (raw: string) => {
    const t = raw.endsWith('\n') ? raw + '​' : raw;
    return links
      ? linkParts(t).map((part, i) =>
          part.url ? (
            <Text key={i} accessibilityRole="link" onPress={() => openUrl(part.url!)} className={`underline ${linkClassName}`}>
              {part.text}
            </Text>
          ) : (
            part.text
          ),
        )
      : t;
  };
  if (parts.length === 1) {
    return (
      <Text selectable={selectable} numberOfLines={numberOfLines} system={parts[0].system} className={runClass(className, parts[0])}>
        {body(parts[0].text)}
      </Text>
    );
  }
  return (
    <View>
      {parts.map((run, i) => (
        <Text key={i} selectable={selectable} system={run.system} className={runClass(className, run)}>
          {body(run.text)}
        </Text>
      ))}
    </View>
  );
}
