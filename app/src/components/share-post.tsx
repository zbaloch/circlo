import * as Clipboard from 'expo-clipboard';
import { useEffect, useMemo, useRef, useState, type ComponentRef } from 'react';
import { FlatList, Modal, Platform, Pressable, Share, useWindowDimensions, View } from 'react-native';

import { ActionSheet } from '@/components/action-sheet';
import type { Anchor } from '@/components/share-button';
import { Avatar } from '@/components/avatar';
import { Button } from '@/components/form';
import { KeyboardSpacer } from '@/components/keyboard-spacer';
import { Icon, type IconName } from '@/components/ui/icon';
import { Spinner } from '@/components/ui/spinner';
import { Text, TextInput } from '@/components/ui/text';
import { loadAddressBook, type AddressBook } from '@/lib/addressbook';
import { useBlocked, visibleConversations } from '@/lib/blocks';
import { CHAT_ENABLED } from '@/lib/features';
import type { StoredAccount } from '@/lib/keystore';
import { memberName, sendMessage, startChat, syncMessaging, useConversations, type Conversation } from '@/lib/messaging';
import type { FeedPost } from '@/lib/posts';
import { postLink, sendPost, sentToast, shareTargets, targetSubtitle, type ShareTarget } from '@/lib/share-post';
import { showToast } from '@/lib/toast';
import { chatTitle } from '@/lib/view-logic';
import { useSidebar } from '@/lib/web-layout';
import { usePalette } from '@/theme/use-palette';

export type { Anchor } from '@/components/share-button';

const MENU_HEIGHT = 112;

/**
 * Send via Chat / Copy link. On a computer, a small menu by the share button, as on X; on phones (and narrow
 * browsers) a sheet from the bottom.
 */
export function ShareMenu({ open, anchor, onChat, onCopy, onClose }: {
  open: boolean;
  anchor?: Anchor;
  onChat: () => void;
  onCopy: () => void;
  onClose: () => void;
}) {
  const wide = useSidebar() !== 'none';
  const { width, height } = useWindowDimensions();
  if (!wide || !anchor) {
    return (
      <ActionSheet
        actions={open ? [...(CHAT_ENABLED ? [{ label: 'Send via Chat', onPress: onChat }] : []), { label: 'Copy link', onPress: onCopy }] : null}
        onClose={onClose}
      />
    );
  }
  // Under the button, its right edge in line with the button's; above it when there's no room below.
  const right = Math.max(8, width - (anchor.x + anchor.width));
  const below = anchor.y + anchor.height + 4 + MENU_HEIGHT < height;
  const place = below ? { top: anchor.y + anchor.height + 4, right } : { bottom: height - anchor.y + 4, right };
  const row = (icon: IconName, label: string, onPress: () => void) => (
    <MenuRow key={label} icon={icon} label={label} onPress={() => { onClose(); onPress(); }} />
  );
  return (
    <Modal visible={open} transparent animationType="fade" onRequestClose={onClose}>
      <Pressable accessibilityLabel="Close" className="flex-1" onPress={onClose} />
      {/* Placed from the button's measured position (no class can say where that is). */}
      <View
        accessibilityRole="menu"
        style={place}
        className="absolute w-60 overflow-hidden rounded-xl border border-border bg-surface py-1 dark:border-border-dark dark:bg-surface-dark">
        {CHAT_ENABLED ? row('chatbubble-outline', 'Send via Chat', onChat) : null}
        {row('link-outline', 'Copy link', onCopy)}
      </View>
    </Modal>
  );
}

function MenuRow({ icon, label, onPress }: { icon: IconName; label: string; onPress: () => void }) {
  const palette = usePalette();
  return (
    <Pressable
      accessibilityRole="menuitem"
      onPress={onPress}
      className="flex-row items-center gap-3 px-4 py-3 hover:bg-surface-raised active:bg-surface-raised dark:hover:bg-surface-raised-dark dark:active:bg-surface-raised-dark">
      <Icon name={icon} size={20} color={palette.ink} />
      <Text className="text-[15px] font-bold text-ink dark:text-ink-dark">{label}</Text>
    </Pressable>
  );
}

/** Copies a post's link and says so. */
export async function copyPostLink(postId: string) {
  try {
    await Clipboard.setStringAsync(postLink(postId));
    showToast('Link copied');
  } catch {
    showToast('Couldn’t copy the link.');
  }
}

/** Whether this device has its own share sheet: phones always; browsers only some (navigator.share). */
export function canShareElsewhere(): boolean {
  if (Platform.OS !== 'web') return true;
  return typeof (globalThis.navigator as { share?: unknown } | undefined)?.share === 'function';
}

/** The phone's own share sheet with the post's link (Messages, WhatsApp, Telegram…), as X's "Share via…". */
export async function sharePostElsewhere(postId: string) {
  const url = postLink(postId);
  try {
    // iOS shows a link's preview from `url`; Android shares `message`.
    await Share.share(Platform.OS === 'ios' ? { url } : { message: url });
  } catch {
    // Closed without sharing, or the browser said no: nothing to say.
  }
}

/**
 * Send via Chat (X's Share): my chats and connections, searchable; pick one or more, add a note if I like, Send. On a
 * computer a panel in the middle of the window (Copy link is in the menu that opened it). On phones, as X's: a tall
 * sheet straight from the share icon, with Copy Link and Share via… along the bottom until someone is picked.
 */
export function SharePostSheet({ account, post, onClose }: { account: StoredAccount; post: FeedPost | null; onClose: () => void }) {
  const palette = usePalette();
  const wide = useSidebar() !== 'none';
  const blocked = useBlocked();
  const all = useConversations();
  const [book, setBook] = useState<AddressBook | null>(null);
  const [loadedFor, setLoadedFor] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [picked, setPicked] = useState<ShareTarget[]>([]);
  const [note, setNote] = useState('');
  const [sending, setSending] = useState(false);
  const postId = post?.postId ?? null;
  const search = useRef<ComponentRef<typeof TextInput>>(null);

  const loaded = !!postId && loadedFor === postId;

  // Fresh people and chats each time it opens.
  useEffect(() => {
    if (!postId) return;
    Promise.allSettled([loadAddressBook(account).then(setBook), syncMessaging(account)]).finally(() => setLoadedFor(postId));
  }, [account, postId]);

  // It starts empty next time.
  const close = () => {
    setQuery('');
    setPicked([]);
    setNote('');
    onClose();
  };

  const titleOf = (c: Conversation) => c.name || chatTitle(c.members.filter((u) => u !== account.userId).map((u) => memberName(c, u, account)));
  const targets = useMemo(
    () => (post ? shareTargets({ chats: visibleConversations(all, blocked), book, myId: account.userId, blocked, post, query, titleOf }) : []),
    // titleOf only reads `account`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [all, blocked, book, account, post, query],
  );

  const toggle = (t: ShareTarget) => setPicked((p) => (p.some((x) => x.key === t.key) ? p.filter((x) => x.key !== t.key) : [...p, t]));
  const send = async () => {
    if (!post || !picked.length || sending) return;
    setSending(true);
    const { sent, failed } = await sendPost(picked, post.postId, note, {
      startChat: (ids) => startChat(account, ids),
      send: (chatId, text) => sendMessage(account, chatId, text),
    });
    setSending(false);
    showToast(sentToast(sent.map((t) => t.title), failed));
    if (!failed) close();
    // Keep the ones that failed picked, to try again.
    else setPicked((p) => p.filter((t) => !sent.includes(t)));
  };

  const bottomActions = !wide && post ? (
    <View className="flex-row gap-6 border-t border-border px-6 pt-4 dark:border-border-dark">
      <RoundAction icon="link-outline" label="Copy Link" onPress={() => { close(); void copyPostLink(post.postId); }} />
      {canShareElsewhere() ? <RoundAction icon="share-outline" label="Share via…" onPress={() => { close(); void sharePostElsewhere(post.postId); }} /> : null}
    </View>
  ) : null;

  return (
    <Modal visible={!!post} transparent animationType={wide ? 'fade' : 'slide'} onRequestClose={close}>
      <View className={`flex-1 bg-black/40 ${wide ? 'items-center justify-center p-6' : ''}`}>
        {wide ? null : <Pressable accessibilityLabel="Close" className="min-h-[10%] flex-1" onPress={close} />}
        <View
          className={
            wide
              ? 'h-[80%] max-h-[720px] w-full max-w-[600px] overflow-hidden rounded-2xl bg-surface dark:bg-surface-dark'
              : 'h-[85%] rounded-t-3xl bg-surface pb-6 dark:bg-surface-dark'
          }>
          {wide ? (
            <View className="flex-row items-center px-4 py-3">
              <Pressable accessibilityRole="button" accessibilityLabel="Close" hitSlop={10} onPress={close} className="h-9 w-9 items-center justify-center rounded-full active:bg-surface-raised dark:active:bg-surface-raised-dark">
                <Icon name="arrow-back" size={20} color={palette.ink} />
              </Pressable>
              <Text className="flex-1 text-center text-lg font-bold text-ink dark:text-ink-dark">Share</Text>
              <View className="w-9" />
            </View>
          ) : (
            <View className="items-center pb-3 pt-3">
              <View className="h-1 w-10 rounded-full bg-border dark:bg-border-dark" />
            </View>
          )}
          {/* An outlined field on a computer (X's); a filled pill on phones. */}
          <Pressable
            accessible={false}
            onPress={() => search.current?.focus()}
            className={`mx-4 mb-2 flex-row items-center gap-2 rounded-full px-4 ${
              wide ? 'border border-border focus-within:border-primary dark:border-border-dark' : 'justify-center bg-surface-raised dark:bg-surface-raised-dark'
            }`}>
            <Icon name="search" size={18} color={palette.muted} />
            <TextInput
              ref={search}
              accessibilityLabel="Search people and chats"
              placeholder="Search"
              placeholderTextColor={palette.muted}
              autoCapitalize="none"
              autoCorrect={false}
              value={query}
              onChangeText={setQuery}
              className={`py-2.5 text-[15px] text-ink outline-none dark:text-ink-dark ${wide || query ? 'flex-1' : ''}`}
            />
          </Pressable>
          <FlatList
            data={targets}
            keyExtractor={(t) => t.key}
            keyboardShouldPersistTaps="handled"
            className="flex-1"
            ListEmptyComponent={
              !loaded ? (
                <Spinner className="py-6" />
              ) : (
                <Text className="px-6 py-6 text-center text-muted dark:text-muted-dark">
                  {query.trim() ? 'Nobody by that name.' : 'Add people first to send them posts.'}
                </Text>
              )
            }
            renderItem={({ item }) => {
              const on = picked.some((x) => x.key === item.key);
              const subtitle = targetSubtitle(item);
              return (
                <Pressable
                  accessibilityRole="checkbox"
                  accessibilityLabel={item.cantSee ? `${item.title}, can’t see this post` : item.title}
                  accessibilityState={{ checked: on, disabled: item.cantSee }}
                  disabled={item.cantSee || sending}
                  onPress={() => toggle(item)}
                  className={`flex-row items-center gap-3 px-4 py-2.5 hover:bg-surface-raised active:bg-surface-raised dark:hover:bg-surface-raised-dark dark:active:bg-surface-raised-dark ${item.cantSee ? 'opacity-40' : ''}`}>
                  <TargetPhoto target={item} />
                  <View className="flex-1">
                    <Text numberOfLines={1} className="text-[15px] font-bold text-ink dark:text-ink-dark">{item.title}</Text>
                    {subtitle ? <Text numberOfLines={1} className="text-[15px] text-muted dark:text-muted-dark">{subtitle}</Text> : null}
                  </View>
                  {on ? <Icon name="checkmark-circle" size={22} color={palette.primary} /> : null}
                </Pressable>
              );
            }}
          />
          {picked.length ? (
            <View className="gap-3 border-t border-border px-4 pt-3 dark:border-border-dark">
              <TextInput
                accessibilityLabel="Add a comment"
                placeholder="Add a comment"
                placeholderTextColor={palette.muted}
                value={note}
                onChangeText={setNote}
                multiline
                maxLength={1000}
                className="max-h-24 rounded-2xl bg-surface-raised px-4 py-2.5 text-[15px] text-ink outline-none dark:bg-surface-raised-dark dark:text-ink-dark"
              />
              <Button label={picked.length > 1 ? `Send to ${picked.length}` : 'Send'} loading={sending} onPress={() => void send()} />
            </View>
          ) : (
            bottomActions
          )}
          {wide ? <View className="h-4" /> : <KeyboardSpacer />}
        </View>
      </View>
    </Modal>
  );
}

/** A person's photo, or a group's first two people's photos overlapping (X style). */
function TargetPhoto({ target }: { target: ShareTarget }) {
  const two = target.others?.slice(0, 2) ?? [];
  if (two.length < 2) return <Avatar id={target.avatarId} name={target.title} uri={target.avatarUrl ?? two[0]?.avatarUrl} />;
  return (
    <View className="h-10 w-10">
      <View className="absolute left-0 top-0">
        <Avatar size="sm" id={two[0].id} name={two[0].name} uri={two[0].avatarUrl} />
      </View>
      <View className="absolute -bottom-1 -right-1 rounded-full border-2 border-surface dark:border-surface-dark">
        <Avatar size="sm" id={two[1].id} name={two[1].name} uri={two[1].avatarUrl} />
      </View>
    </View>
  );
}

/** One of the round buttons along the bottom on phones (Copy Link, Share via…). */
function RoundAction({ icon, label, onPress }: { icon: IconName; label: string; onPress: () => void }) {
  const palette = usePalette();
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={onPress} className="items-center gap-1.5 active:opacity-70">
      <View className="h-14 w-14 items-center justify-center rounded-full bg-surface-raised dark:bg-surface-raised-dark">
        <Icon name={icon} size={24} color={palette.ink} />
      </View>
      <Text className="text-[13px] text-ink dark:text-ink-dark">{label}</Text>
    </Pressable>
  );
}
