import { useEffect, useState } from "react";
import { Modal, Pressable, View } from "react-native";

import {
  type Dialog,
  dismissDialog,
  orderedButtons,
  pressDialogButton,
  registerDialogHost,
  useDialog,
} from "@/lib/dialog";

import { Text } from "./text";

/**
 * Renders the current in-app dialog (lib/dialog.ts): a centred card, Cancel last. A confirmation (one action and
 * Cancel) has stacked pill buttons, the action filled; a menu (several actions) is plain rows with red words for the
 * destructive ones (owner 2026-12-11, after an impeccable audit: a menu was a stack of filled red pills). The app's root
 * host is its own Modal; `inline` draws over its parent instead, for use inside a bottom sheet's Modal.
 */
export function DialogHost({ inline = false }: { inline?: boolean }) {
  const [host] = useState(() => Symbol("dialog-host"));
  useEffect(() => registerDialogHost(host), [host]);
  const dialog = useDialog(host);
  if (inline) {
    return dialog ? (
      <View className="absolute inset-0">
        <DialogCard dialog={dialog} />
      </View>
    ) : null;
  }
  return (
    <Modal
      visible={!!dialog}
      transparent
      animationType="fade"
      statusBarTranslucent
      onRequestClose={dismissDialog}
    >
      <DialogCard dialog={dialog} />
    </Modal>
  );
}

function DialogCard({ dialog }: { dialog: Dialog | null }) {
  return (
    <Pressable
      accessibilityLabel="Close"
      className="flex-1 items-center justify-center bg-black/50 px-8"
      onPress={dismissDialog}
    >
      {dialog ? (
        // Inner Pressable swallows taps so tapping the card doesn't dismiss it.
        <Pressable
          accessibilityRole="alert"
          className="w-full max-w-[320px] gap-5 rounded-2xl bg-surface p-6 dark:bg-surface-dark"
        >
          <View className="gap-2">
            <Text className="text-xl font-extrabold text-ink dark:text-ink-dark">
              {dialog.title}
            </Text>
            {dialog.message ? (
              <Text className="text-[15px] leading-5 text-muted dark:text-muted-dark">
                {dialog.message}
              </Text>
            ) : null}
          </View>
          {isMenu(dialog) ? (
            <View className="-mx-6 -mb-3 border-t border-border dark:border-border-dark">
              {orderedButtons(dialog.buttons).map((b, i, all) => (
                <Pressable
                  key={b.text}
                  testID="dialog-row"
                  accessibilityRole="button"
                  accessibilityLabel={b.text}
                  onPress={() => pressDialogButton(b)}
                  className={`px-6 py-3.5 active:bg-surface-raised dark:active:bg-surface-raised-dark ${i < all.length - 1 ? "border-b border-border dark:border-border-dark" : ""}`}
                >
                  <Text
                    className={
                      b.style === "destructive"
                        ? "text-[16px] font-semibold text-danger dark:text-danger-dark"
                        : b.style === "cancel"
                          ? "text-[16px] text-muted dark:text-muted-dark"
                          : "text-[16px] font-semibold text-ink dark:text-ink-dark"
                    }
                  >
                    {b.text}
                  </Text>
                </Pressable>
              ))}
            </View>
          ) : (
            <View className="gap-3">
              {orderedButtons(dialog.buttons).map((b) => (
                <Pressable
                  key={b.text}
                  testID="dialog-button"
                  accessibilityRole="button"
                  onPress={() => pressDialogButton(b)}
                  className={
                    b.style === "destructive"
                      ? "items-center rounded-full bg-danger-fill py-3 active:opacity-80"
                      : b.style === "cancel"
                        ? "items-center rounded-full border border-border py-3 active:bg-surface-raised dark:border-border-dark dark:active:bg-surface-raised-dark"
                        : "items-center rounded-full bg-ink py-3 active:opacity-80 dark:bg-ink-dark"
                  }
                >
                  <Text
                    className={
                      b.style === "cancel"
                        ? "text-[15px] font-bold text-ink dark:text-ink-dark"
                        : b.style === "destructive"
                          ? "text-[15px] font-bold text-white"
                          : "text-[15px] font-bold text-surface dark:text-surface-dark"
                    }
                  >
                    {b.text}
                  </Text>
                </Pressable>
              ))}
            </View>
          )}
        </Pressable>
      ) : null}
    </Pressable>
  );
}

/** A menu: more than one action besides Cancel. One action (or none) is a confirmation or a notice. */
function isMenu(dialog: Dialog): boolean {
  return dialog.buttons.filter((b) => b.style !== "cancel").length > 1;
}
