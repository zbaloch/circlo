import type { ReactNode } from 'react';
import { Modal, Pressable, View } from 'react-native';

import { KeyboardSpacer } from '@/components/keyboard-spacer';
import { DialogHost } from '@/components/ui/dialog-host';
import { Text } from '@/components/ui/text';

/**
 * A bottom sheet, the app's look: a handle, a title, its rows. Scrolls when long. It rises with the keyboard, so a
 * field in it (a list's name) stays above it: keyboard-controller follows the keyboard inside modals too.
 *
 * `tall`: a fixed height instead of fitting its content, for sheets whose content changes as you use them (search
 * results): the top stays put, and a `flex-1` child takes the room that's left (less while the keyboard is up).
 *
 * A dialog opened from the sheet ("Remove from Shelf?") shows inside it, over it: a second Modal stacked with the
 * sheet's isn't presented on iPhones and can leave an invisible layer on Android.
 */
export function Sheet({ visible, title, onClose, children, tall = false }: {
  visible: boolean;
  title: string;
  onClose: () => void;
  children: ReactNode;
  tall?: boolean;
}) {
  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      {/* The whole window dims (on a wide screen too); the panel sits in the app's column. */}
      <View testID="sheet-panel" className="flex-1 bg-black/40">
        <Pressable accessibilityLabel="Close" className="flex-1" onPress={onClose} />
        <View className={`${tall ? 'h-[85%]' : 'max-h-[75%]'} rounded-t-3xl bg-surface web:w-full web:max-w-[600px] web:self-center pb-8 pt-3 dark:bg-surface-dark`}>
          <View className="items-center pb-2">
            <View className="h-1 w-10 rounded-full bg-border dark:bg-border-dark" />
          </View>
          <Text className="px-5 pb-2 text-base font-bold text-ink dark:text-ink-dark">{title}</Text>
          {children}
          <KeyboardSpacer />
        </View>
        <DialogHost inline />
      </View>
    </Modal>
  );
}

// Chips moved to their own file so screens that only need them don't load the sheet (and its keyboard spacer).
export { ChoiceChips } from '@/components/choice-chips';
