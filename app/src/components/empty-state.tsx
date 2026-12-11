import { View } from 'react-native';

import { Button } from './form';
import { Text } from '@/components/ui/text';

type Props = { title: string; body?: string; actionLabel?: string; onAction?: () => void };

/**
 * An empty or unavailable screen, as X draws them: a large bold heading, one plain sentence and, when there's something
 * to do, a button, left-aligned in a narrow column. No icon in a tinted circle (owner 2026-12-11, after an impeccable
 * audit: that template is the most recognisable generated look).
 */
export function EmptyState({ title, body, actionLabel, onAction }: Props) {
  return (
    <View className="flex-1 items-center justify-center px-8">
      <View className="w-full max-w-[340px] gap-2">
        <Text accessibilityRole="header" className="text-[31px] font-extrabold leading-9 text-ink dark:text-ink-dark">
          {title}
        </Text>
        {body ? <Text className="text-[15px] leading-5 text-muted dark:text-muted-dark">{body}</Text> : null}
        {actionLabel && onAction ? (
          <View className="mt-5 self-start">
            <Button label={actionLabel} onPress={onAction} />
          </View>
        ) : null}
      </View>
    </View>
  );
}
