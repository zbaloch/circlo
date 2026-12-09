import { useRef, useState, type ReactNode } from 'react';
import { Animated, PanResponder, Pressable, ScrollView, View, type GestureResponderEvent, type TextInputInstance } from 'react-native';
import Swipeable from 'react-native-gesture-handler/ReanimatedSwipeable';

import { Button } from '@/components/form';
import { ChoiceChips, Sheet } from '@/components/sheet';
import { Icon } from '@/components/ui/icon';
import { Text, TextInput } from '@/components/ui/text';
import { DELETE_WIDTH, HOLD_MS, HOLD_SLOP, opensOnRelease, rowOffset, takesSwipe } from '@/lib/hold-swipe';
import type { Todo, TodoList } from '@/lib/todos';
import { useMouseDrag } from '@/lib/mouse-drag';
import { isTouchWeb } from '@/lib/touch-web';
import { usePalette } from '@/theme/use-palette';

/**
 * One to-do, like a line on paper: a round box to tick and the title, crossed through once ticked, with a quiet mark
 * beside it when it has notes (and its list under it, in Completed under All). Tapping opens it; with
 * {@code onDrag}, a long press picks it up to move; with {@code onDelete}, swiping it left shows Delete.
 */
export function TodoRow({ todo, listName, checked, onToggle, onOpen, onDrag, onDelete }: {
  todo: Todo;
  listName?: string;
  checked: boolean;
  onToggle: () => void;
  onOpen?: () => void;
  onDrag?: () => void;
  onDelete?: () => void;
}) {
  const palette = usePalette();
  const notes = todo.noteCount > 0;
  const mouse = useMouseDrag(onDrag);
  const row = (
    <View className="flex-row items-start gap-3 bg-surface px-4 py-3 dark:bg-surface-dark">
      <Pressable
        accessibilityRole="checkbox"
        accessibilityLabel={todo.title}
        accessibilityState={{ checked }}
        hitSlop={10}
        onPress={onToggle}
        className={`mt-0.5 h-6 w-6 items-center justify-center rounded-full border-2 ${
          checked ? 'border-primary bg-primary dark:border-primary-dark dark:bg-primary-dark' : 'border-muted dark:border-muted-dark'
        }`}>
        {checked ? <Icon name="checkmark" size={15} color={palette.onPrimary} /> : null}
      </Pressable>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${todo.title}${notes ? ', has notes' : ''}`}
        accessibilityHint={onOpen ? 'Opens the to-do and its notes' : undefined}
        disabled={!onOpen && !onDrag}
        onPressIn={mouse.onPressIn}
        onPress={() => !mouse.wasDragged() && onOpen?.()}
        onLongPress={onDrag}
        delayLongPress={250}
        className="flex-1 gap-0.5 web:select-none">
        <View className="flex-row items-start gap-1.5">
          <Text className={`shrink text-[16px] leading-snug ${checked ? 'text-muted line-through dark:text-muted-dark' : 'text-ink dark:text-ink-dark'}`}>
            {todo.title}
          </Text>
          {notes ? (
            <View className="pt-1">
              <Icon name="document-text-outline" size={14} color={palette.muted} accessibilityLabel="Has notes" />
            </View>
          ) : null}
        </View>
        {listName ? <Text className="text-sm text-muted dark:text-muted-dark">{listName}</Text> : null}
      </Pressable>
    </View>
  );
  return onDelete ? <SwipeToDelete label={todo.title} onDelete={onDelete}>{row}</SwipeToDelete> : row;
}

/** Swiping a row left shows a red Delete behind it; tapping that deletes. Phones and web alike. */
function SwipeToDelete({ label, onDelete, children }: { label: string; onDelete: () => void; children: ReactNode }) {
  if (isTouchWeb()) return <HoldToSwipe label={label} onDelete={onDelete}>{children}</HoldToSwipe>;
  return (
    <Swipeable
      friction={2}
      rightThreshold={40}
      overshootRight={false}
      renderRightActions={(_progress, _translation, methods) => (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Delete ${label}`}
          onPress={() => {
            methods.close();
            onDelete();
          }}
          className="w-24 items-center justify-center bg-danger-fill active:opacity-80">
          <Text className="font-bold text-white">Delete</Text>
        </Pressable>
      )}>
      {children}
    </Swipeable>
  );
}

/**
 * Swipe to delete in a phone's browser (owner 2026-12-03). The gesture library's swipeable row held on to every finger
 * that touched it, so a list of them wouldn't scroll properly in Chrome on an iPhone. Here the row is swiped only after
 * the finger holds it still for a moment (lib/hold-swipe); every other touch is a scroll, left to the browser. Built on
 * React Native's own touch handling, which never stops the browser scrolling.
 */
function HoldToSwipe({ label, onDelete, children }: { label: string; onDelete: () => void; children: ReactNode }) {
  const [swipe] = useState(holdToSwipe);
  return (
    <View className="overflow-hidden">
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`Delete ${label}`}
        onPress={() => {
          swipe.close();
          onDelete();
        }}
        className="absolute bottom-0 right-0 top-0 w-24 items-center justify-center bg-danger-fill active:opacity-80">
        <Text className="font-bold text-white">Delete</Text>
      </Pressable>
      <Animated.View {...swipe.handlers} className="select-none" style={{ transform: [{ translateX: swipe.offset }] }}>
        {children}
      </Animated.View>
    </View>
  );
}

/** One row's hold-then-swipe: where it sits, and the touch handlers that move it. */
function holdToSwipe() {
  const offset = new Animated.Value(0);
  let open = false;
  let held = false;
  let start = { x: 0, y: 0 };
  let timer: ReturnType<typeof setTimeout> | undefined;

  const settle = (opened: boolean) => {
    open = opened;
    Animated.timing(offset, { toValue: opened ? -DELETE_WIDTH : 0, duration: 150, useNativeDriver: false }).start();
  };
  const letGo = () => clearTimeout(timer);
  const responder = PanResponder.create({
    // Open, the row takes the next touch (to slide it shut, or a tap to close it); closed, only a held sideways move.
    onStartShouldSetPanResponderCapture: () => open,
    onMoveShouldSetPanResponderCapture: (_e, g) => open || takesSwipe(held, g.dx, g.dy),
    onPanResponderTerminationRequest: () => false,
    onPanResponderMove: (_e, g) => offset.setValue(rowOffset(g.dx, open)),
    onPanResponderRelease: (_e, g) => settle(open && Math.abs(g.dx) <= HOLD_SLOP ? false : opensOnRelease(g.dx, open)),
    onPanResponderTerminate: () => settle(open),
  });

  return {
    offset,
    close: () => settle(false),
    handlers: {
      ...responder.panHandlers,
      onTouchStart: (e: GestureResponderEvent) => {
        letGo();
        held = false;
        start = { x: e.nativeEvent.pageX, y: e.nativeEvent.pageY };
        timer = setTimeout(() => (held = true), HOLD_MS);
      },
      // Moving before the hold is up makes it a scroll.
      onTouchMove: (e: GestureResponderEvent) => {
        if (!held && Math.hypot(e.nativeEvent.pageX - start.x, e.nativeEvent.pageY - start.y) > HOLD_SLOP) letGo();
      },
      onTouchEnd: letGo,
      onTouchCancel: letGo,
    },
  };
}

/** Quick add, pinned at the bottom: type a to-do and press return; the field stays open for the next one. */
export function QuickAdd({ placeholder, onAdd }: { placeholder: string; onAdd: (title: string) => Promise<void> }) {
  const palette = usePalette();
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const field = useRef<TextInputInstance>(null);
  const title = text.trim();
  // The cursor stays in the field for the next one (owner 2026-12-09: on the web, Enter or the button took it out).
  const add = async () => {
    if (!title || busy) return;
    setBusy(true);
    field.current?.focus();
    try {
      await onAdd(title);
      setText('');
    } finally {
      setBusy(false);
      field.current?.focus();
    }
  };
  return (
    <View className="flex-row items-end gap-2 border-t border-border bg-surface px-3 py-2 dark:border-border-dark dark:bg-surface-dark">
      <TextInput
        ref={field}
        accessibilityLabel="New to-do"
        placeholder={placeholder}
        placeholderTextColor={palette.muted}
        value={text}
        onChangeText={setText}
        onSubmitEditing={() => void add()}
        submitBehavior="submit"
        // The web's text field knows only this (a single line blurs on Enter without it).
        blurOnSubmit={false}
        returnKeyType="done"
        maxLength={500}
        className="max-h-28 flex-1 rounded-2xl bg-surface-raised px-4 py-2 text-base text-ink dark:bg-surface-raised-dark dark:text-ink-dark"
      />
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Add to-do"
        disabled={!title || busy}
        onPress={() => void add()}
        className={`h-10 w-10 items-center justify-center rounded-full bg-primary dark:bg-primary-dark ${!title || busy ? 'opacity-50' : ''}`}>
        <Icon name="arrow-up" size={20} color={palette.onPrimary} />
      </Pressable>
    </View>
  );
}

/**
 * What I'm looking at, above the to-dos: which list ("All ▾", or one, picked from a list) and a Completed toggle, as
 * in Feeds' source picker and Unread.
 */
export function TodoFilterBar({ listLabel, completed, onPickList, onCompleted }: {
  listLabel: string;
  completed: boolean;
  onPickList: () => void;
  onCompleted: (completed: boolean) => void;
}) {
  const palette = usePalette();
  return (
    <View className="flex-row items-center gap-2 border-b border-border px-4 py-2.5 dark:border-border-dark">
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`Showing ${listLabel}`}
        accessibilityHint="Choose all lists or one"
        onPress={onPickList}
        className="shrink flex-row items-center gap-1.5 rounded-full border border-border px-3.5 py-1.5 active:bg-surface-raised dark:border-border-dark dark:active:bg-surface-raised-dark">
        <Text numberOfLines={1} className="shrink font-semibold text-ink dark:text-ink-dark">
          {listLabel}
        </Text>
        <Icon name="chevron-down" size={16} color={palette.ink} />
      </Pressable>
      <Pressable
        accessibilityRole="switch"
        accessibilityLabel="Completed"
        accessibilityState={{ checked: completed }}
        onPress={() => onCompleted(!completed)}
        className={`rounded-full border px-3.5 py-1.5 ${
          completed ? 'border-primary bg-primary dark:border-primary-dark dark:bg-primary-dark' : 'border-border active:bg-surface-raised dark:border-border-dark dark:active:bg-surface-raised-dark'
        }`}>
        <Text className={completed ? 'font-semibold text-on-primary dark:text-on-primary-dark' : 'text-ink dark:text-ink-dark'}>Completed</Text>
      </Pressable>
    </View>
  );
}

/** All, then each list, and New list; a check on the one shown. */
export function ListPicker({ visible, lists, selected, onSelect, onNewList, onClose }: {
  visible: boolean;
  lists: TodoList[];
  selected: string | null;
  onSelect: (listId: string | null) => void;
  onNewList: () => void;
  onClose: () => void;
}) {
  const palette = usePalette();
  const row = (key: string, listId: string | null, label: string) => {
    const on = listId === selected;
    return (
      <Pressable
        key={key}
        accessibilityRole="button"
        accessibilityLabel={label}
        accessibilityState={{ selected: on }}
        onPress={() => {
          onClose();
          onSelect(listId);
        }}
        className="flex-row items-center gap-3 px-5 py-3 active:bg-surface-raised dark:active:bg-surface-raised-dark">
        <Icon name="list-todo" size={20} color={palette.muted} />
        <Text numberOfLines={1} className={`flex-1 text-base ${on ? 'font-bold' : ''} text-ink dark:text-ink-dark`}>
          {label}
        </Text>
        <View className="w-6 items-end">{on ? <Icon name="checkmark" size={20} color={palette.ink} /> : null}</View>
      </Pressable>
    );
  };
  return (
    <Sheet visible={visible} title="Show" onClose={onClose}>
      <ScrollView>
        {row('all', null, 'All')}
        {lists.map((l) => row(l.listId, l.listId, l.name))}
        <Pressable
          accessibilityRole="button"
          onPress={() => {
            onClose();
            onNewList();
          }}
          className="flex-row items-center gap-3 px-5 py-3 active:bg-surface-raised dark:active:bg-surface-raised-dark">
          <Icon name="add" size={20} color={palette.primary} />
          <Text className="text-base font-semibold text-primary dark:text-primary-dark">New list</Text>
        </Pressable>
      </ScrollView>
    </Sheet>
  );
}

/** Asks for a list's name (new, or renaming). */
export function ListNameSheet({ visible, title, initial, onSave, onClose }: {
  visible: boolean;
  title: string;
  initial: string;
  onSave: (name: string) => Promise<void>;
  onClose: () => void;
}) {
  return (
    <Sheet visible={visible} title={title} onClose={onClose}>
      {visible ? <ListNameForm initial={initial} onSave={onSave} onClose={onClose} /> : null}
    </Sheet>
  );
}

function ListNameForm({ initial, onSave, onClose }: { initial: string; onSave: (name: string) => Promise<void>; onClose: () => void }) {
  const palette = usePalette();
  const [name, setName] = useState(initial);
  const [busy, setBusy] = useState(false);
  const save = async () => {
    if (!name.trim() || busy) return;
    setBusy(true);
    try {
      await onSave(name.trim());
      onClose();
    } finally {
      setBusy(false);
    }
  };
  return (
    <View className="gap-4 px-5 pt-1">
      <TextInput
        accessibilityLabel="List name"
        autoFocus
        placeholder="Groceries, Work, Trip…"
        placeholderTextColor={palette.muted}
        value={name}
        onChangeText={setName}
        onSubmitEditing={() => void save()}
        maxLength={100}
        className="rounded-lg border border-border px-4 py-3 text-[15px] text-ink focus:border-primary dark:border-border-dark dark:text-ink-dark"
      />
      <Button label="Save" onPress={() => void save()} loading={busy} disabled={!name.trim()} />
    </View>
  );
}

// The sheet and chips moved to components/sheet (People uses them too, without the swipe library).
export { ChoiceChips, Sheet };
