import { ContentText } from '@/components/content-text';
import { copyAction } from '@/lib/copy';
import { textDirection, usesSystemFont } from '@/lib/script';
import { Icon } from '@/components/ui/icon';
import { Image } from 'expo-image';
import * as ImagePicker from 'expo-image-picker';
import { Redirect, router, useFocusEffect, useLocalSearchParams, useNavigation } from 'expo-router';

import { CALLS_ENABLED, CHAT_ENABLED } from '@/lib/features';
import { type ChatCall, startCall, startGroupCall, useCallsEnabled, useChatCall } from '@/lib/calls';
import { CallRow } from '@/components/call-row';
import { useCallback, useEffect, useRef, useState } from 'react';
import { FlatList, Linking, Modal, Platform, Pressable, ScrollView, View, type TextInputInstance } from 'react-native';
import { KeyboardSpacer } from '@/components/keyboard-spacer';
import { SafeAreaView } from 'react-native-safe-area-context';

import { ActionSheet, type SheetAction } from '@/components/action-sheet';
import { Avatar } from '@/components/avatar';
import { chatMenu } from '@/components/chat-menu';
import { ChatTitle } from '@/components/chat-title';
import { openProfile } from '@/components/post-actions';
import { MediaGrid } from '@/components/post-media';
import { SharedPostCard } from '@/components/shared-post-card';
import { sharedPostId } from '@/lib/share-post';
import { SwipeToReply } from '@/components/swipe-to-reply';
import { PasteImageButton, PasteListener } from '@/components/paste-image';
import { addPasted } from '@/lib/paste-logic';
import { showToast } from '@/lib/toast';
import { blockUser, refreshBlocked, useBlocked, visibleMessages } from '@/lib/blocks';
import { openViewer } from '@/lib/feed-store';
import { useMe } from '@/lib/me';
import { discardPicked, discardPrepared, MAX_IMAGES, prepare, upload, uploadVoice, type PickedMedia, type PreparedItem } from '@/lib/media';
import { ensureMicrophone } from '@/lib/microphone';
import { stopVoice } from '@/lib/voice-player';
import { canRecordVoice } from '@/lib/voice-support';
import { VoiceMessage } from '@/components/voice-message';
import { VoiceRecorderBar } from '@/components/voice-recorder';
import { canEditMessage } from '@/lib/edits';
import {
  deleteForMe,
  deleteMessage,
  editMessage,
  loadBackTo,
  loadOlder,
  markRead,
  memberName,
  ownsGroup,
  quoteLines,
  quoteOf,
  removePerson,
  renameGroup,
  sendMessage,
  syncMessaging,
  useConversations,
  type ChatMessage,
  type ChatQuote,
  NOT_CONNECTED,
} from '@/lib/messaging';
import { useSession } from '@/lib/session';
import { chatTitle, clockTime, dayLabel, endsRun } from '@/lib/view-logic';
import { onLiveChange } from '@/lib/live';
import { usePalette } from '@/theme/use-palette';
import { Text, TextInput } from '@/components/ui/text';
import { DialogHost } from '@/components/ui/dialog-host';
import { dialogOpen, dismissDialog, showAlert } from '@/lib/dialog';
import { Spinner } from '@/components/ui/spinner';
import { ChatSkeleton } from '@/components/ui/skeleton';
import { LoadFailed } from '@/components/load-failed';
import { EmptyState } from '@/components/empty-state';

type Row = { kind: 'day'; label: string; key: string } | { kind: 'msg'; msg: ChatMessage; key: string; showName: boolean; lastOfRun: boolean };

/**
 * Chat (PLAN.md 2A): bubbles (mine on the right in the primary colour), date separators, replies to one message, composer.
 * It opens on the latest messages, already at the bottom (an inverted list, so nothing scrolls into place), and loads
 * older ones as I scroll back (owner 2026-12-02). Placeholders show until the server answers, and a failed load says so.
 */
/** Chat is hidden for now (lib/features): a direct link lands on Home. */
export default function ChatScreenRoute() {
  return CHAT_ENABLED ? <ChatScreen /> : <Redirect href="/" />;
}

/** A group call is on in this chat and I'm not in it: who's in it, and Join. */
function GroupCallBar({ call, onJoin }: { call: ChatCall; onJoin: () => void }) {
  const palette = usePalette();
  const names = call.people.map((p) => p.name);
  const who = names.length === 0 ? '' : names.length <= 2 ? names.join(' and ') : `${names.slice(0, 2).join(', ')} and ${names.length - 2} more`;
  return (
    <View className="flex-row items-center gap-3 border-b border-border bg-surface-raised px-4 py-2 dark:border-border-dark dark:bg-surface-raised-dark">
      <Icon name={call.video ? 'videocam' : 'call'} size={20} color={palette.success} />
      <View className="flex-1">
        <Text className="text-base font-semibold text-ink dark:text-ink-dark">{call.video ? 'Group video call' : 'Group voice call'}</Text>
        {who ? (
          <Text numberOfLines={1} className="text-sm text-muted dark:text-muted-dark">
            {who}
          </Text>
        ) : null}
      </View>
      <Pressable accessibilityRole="button" accessibilityLabel="Join the group call" onPress={onJoin} className="rounded-full bg-success px-4 py-1.5 active:opacity-80 dark:bg-success-dark">
        <Text className="text-sm font-bold text-white">Join</Text>
      </Pressable>
    </View>
  );
}

/** What the chat shows, newest first (the list is inverted, so it starts at the bottom): messages under their days. */
function chatRows(shown: ChatMessage[], group: boolean): Row[] {
  const rows: Row[] = [];
  let lastDay = '';
  let lastSender = '';
  for (const [i, m] of shown.entries()) {
    const day = dayLabel(m.createdAtMs);
    if (day !== lastDay) {
      rows.push({ kind: 'day', label: day, key: `d${m.seq}` });
      lastDay = day;
      lastSender = '';
    }
    rows.push({ kind: 'msg', msg: m, key: `m${m.seq}`, showName: !m.mine && group && m.senderUser !== lastSender, lastOfRun: endsRun(m, shown[i + 1]) });
    lastSender = m.senderUser;
  }
  return rows.reverse();
}

export function ChatScreen() {
  // `message`: open at this one (its place in the chat), found in Search.
  const { id, message } = useLocalSearchParams<{ id: string; message?: string }>();
  const session = useSession();
  const account = session.status === 'signedIn' ? session.account : null;
  const navigation = useNavigation();
  const palette = usePalette();
  const conv = useConversations().find((c) => c.groupId === id);
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  // Photos or a video waiting to go with the next message (picked or pasted), shown above the composer.
  const [staged, setStaged] = useState<PickedMedia[]>([]);
  const stagedNow = useRef<PickedMedia[]>([]);
  useEffect(() => {
    stagedNow.current = staged;
  }, [staged]);
  // Leaving the chat throws away anything not sent, and stops a voice message playing.
  useEffect(
    () => () => {
      discardPicked(stagedNow.current);
      stopVoice();
    },
    [],
  );
  // Calls, when the server takes them: a 1:1 chat calls the other person; a group starts its group call, or joins the
  // one that's on (owner 2026-12-02).
  const callsOn = useCallsEnabled() && CALLS_ENABLED;
  const groupChat = !!conv && conv.members.length > 1;
  const groupCall = useChatCall(conv?.groupId, callsOn && groupChat && !!conv?.active);
  const call = (video: boolean) => {
    const other = conv?.members[0];
    if (!conv || !account || !other) return;
    const told = (problem: string | null) => {
      if (problem) showAlert('Call', problem);
    };
    if (conv.members.length > 1) {
      void startGroupCall(conv.groupId, title, video).then(told);
      return;
    }
    const p = conv.people[other];
    void startCall(conv.groupId, { userId: other, name: memberName(conv, other, account), avatarUrl: p?.avatarUrl }, video).then(told);
  };
  // Recording a voice message: the composer becomes the recording bar.
  const [recording, setRecording] = useState(false);
  const [members, setMembers] = useState(false);
  // ⋯ in the header: People (a group), and deleting, clearing or leaving the chat (owner 2026-12-03).
  const [sheet, setSheet] = useState<SheetAction[] | null>(null);
  // The message the next one replies to, and the one briefly highlighted after tapping a quote.
  const [replying, setReplying] = useState<ChatMessage | null>(null);
  const [flash, setFlash] = useState<string | null>(null);
  // The message under the pointer, on the web, whose "…" shows.
  const [hovered, setHovered] = useState<string | null>(null);
  // My message whose words are in the composer to change (owner 2026-12-08), and what I'd written before, for after.
  const [editing, setEditing] = useState<ChatMessage | null>(null);
  const [keptText, setKeptText] = useState('');
  // The group's name while its owner changes it in People (null: not changing it).
  const [naming, setNaming] = useState<string | null>(null);
  const input = useRef<TextInputInstance>(null);
  const me = useMe();
  const blocked = useBlocked();
  const list = useRef<FlatList<Row>>(null);
  // The first load from the server, and loading older messages while scrolling back. Once a chat has loaded, a failed
  // refresh keeps what's on screen (the next one catches up).
  const [status, setStatus] = useState<'loading' | 'error' | 'ready'>('loading');
  const [older, setOlder] = useState<'idle' | 'loading' | 'error'>('idle');

  const sync = useCallback(() => {
    if (!account) return;
    syncMessaging(account, id).then(
      () => setStatus('ready'),
      () => setStatus((s) => (s === 'ready' ? s : 'error')),
    );
  }, [account, id]);
  const retry = () => {
    setStatus('loading');
    sync();
  };
  useFocusEffect(
    useCallback(() => {
      refreshBlocked().catch(() => {});
      sync();
      // New messages arrive the moment the server signals them; the timer is only a fallback.
      const off = onLiveChange(sync);
      const timer = setInterval(sync, 15_000);
      return () => {
        off();
        clearInterval(timer);
      };
    }, [sync]),
  );

  const names = account && conv ? conv.members.map((u) => memberName(conv, u, account)) : [];
  const title = conv?.name || chatTitle(names);
  useEffect(() => {
    navigation.setOptions({
      title,
      // Their photo and name; tapping opens their profile (or, in a group, who's in it).
      headerTitle: account && conv ? () => <ChatTitle conv={conv} account={account} onGroup={() => setMembers(true)} /> : undefined,
      // Video and voice call (owner 2026-12-01: in place of the people icon in a 1:1 chat; 2026-12-02: a group call in a
      // group). A group: who's in it too.
      headerRight: () =>
        conv ? (
          <View className="flex-row items-center pr-2">
            {callsOn && conv.active && !conv.closed ? (
              <>
                <Pressable accessibilityRole="button" accessibilityLabel={groupChat ? 'Group video call' : 'Video call'} hitSlop={6} onPress={() => call(true)} className="px-3 py-1 active:opacity-60">
                  <Icon name="videocam" size={24} color={palette.ink} />
                </Pressable>
                <Pressable accessibilityRole="button" accessibilityLabel={groupChat ? 'Group voice call' : 'Voice call'} hitSlop={6} onPress={() => call(false)} className="px-3 py-1 active:opacity-60">
                  <Icon name="call" size={22} color={palette.ink} />
                </Pressable>
              </>
            ) : null}
            {account && conv.active ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="More"
                hitSlop={6}
                onPress={() => setSheet(chatMenu({ conv, account, title, onPeople: () => setMembers(true), onGone: () => router.back() }))}
                className="px-3 py-1 active:opacity-60">
                <Icon name="ellipsis-horizontal" size={22} color={palette.ink} />
              </Pressable>
            ) : null}
          </View>
        ) : null,
    });
    // `call` reads the chat, which is in the list.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [navigation, title, palette.ink, account, conv, callsOn]);
  useEffect(() => {
    if (conv) markRead(conv.groupId);
  }, [conv, conv?.messages.length]);

  // Opened from Search at a message: loads back to it, then shows it as tapping a quote does.
  const target = message && /^\d{1,15}$/.test(message) ? Number(message) : null;
  const [arrived, setArrived] = useState<number | null>(null);
  const loaded = !!conv?.loaded;
  useEffect(() => {
    if (!account || !loaded || target === null) return;
    let wanted = true;
    loadBackTo(account, id, target, () => wanted).then(
      (there) => {
        if (!wanted) return;
        if (there) setArrived(target);
        else showToast('That message isn’t here any more.');
      },
      () => wanted && showToast('Couldn’t load that message. Try again.'),
    );
    return () => {
      wanted = false;
    };
  }, [account, id, loaded, target]);
  useEffect(() => {
    if (arrived === null || !conv) return;
    const rows = chatRows(visibleMessages(conv.messages, blocked), conv.members.length > 1);
    const index = rows.findIndex((r) => r.kind === 'msg' && r.msg.seq === arrived);
    const row = rows[index];
    if (!row || row.kind !== 'msg') return;
    const found = row.msg.messageId;
    const show = requestAnimationFrame(() => {
      list.current?.scrollToIndex({ index, animated: false, viewPosition: 0.5 });
      setFlash(found);
    });
    const done = setTimeout(() => setFlash((f) => (f === found ? null : f)), 2500);
    return () => {
      cancelAnimationFrame(show);
      clearTimeout(done);
    };
    // Once, when it's there: later messages mustn't pull me back to it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [arrived]);

  if (!account || !conv) {
    return (
      <View className="flex-1 bg-surface dark:bg-surface-dark">
        {status === 'error' ? (
          <EmptyState title="Couldn’t load this chat" body="Check your connection and try again." actionLabel="Try again" onAction={retry} />
        ) : status === 'ready' ? (
          <EmptyState title="Chat not available" body="It may have been deleted, or you’re no longer in it." />
        ) : (
          <View className="flex-1 justify-end">
            <ChatSkeleton />
          </View>
        )}
      </View>
    );
  }

  const shown = visibleMessages(conv.messages, blocked);
  const data = chatRows(shown, conv.members.length > 1);
  // A reply to a message that has since been deleted (for everyone, or for me) is dropped.
  const replyingTo = replying && shown.some((m) => m.seq === replying.seq) ? replying : null;
  // So is editing one; its newest words (another device may have changed them) are the ones on screen.
  const editingNow = editing ? (shown.find((m) => m.messageId === editing.messageId) ?? null) : null;
  const nameOf = (userId: string) => memberName(conv, userId, account);

  const reply = (msg: ChatMessage) => {
    if (editing) stopEditing();
    setReplying(msg);
    input.current?.focus();
  };

  const startEditing = (msg: ChatMessage) => {
    if (!editing) setKeptText(text);
    setEditing(msg);
    setReplying(null);
    setText(msg.text);
    input.current?.focus();
  };
  function stopEditing() {
    setEditing(null);
    setText(keptText);
    setKeptText('');
  }
  const saveEdit = async (msg: ChatMessage) => {
    if (sending) return;
    if (text.trim() === msg.text.trim()) return stopEditing();
    setSending(true);
    try {
      await editMessage(account, conv.groupId, msg, text);
      stopEditing();
    } catch (e) {
      showAlert('Couldn’t save', e instanceof Error ? e.message : 'Check your connection and try again.');
    } finally {
      setSending(false);
    }
  };

  // Tapping a quote scrolls to the message it quotes, when it's loaded, and highlights it for a moment.
  const jump = (quote: ChatQuote) => {
    const index = data.findIndex((r) => r.kind === 'msg' && r.msg.messageId === quote.messageId);
    if (!quote.available || index < 0) return;
    list.current?.scrollToIndex({ index, animated: true, viewPosition: 0.5 });
    setFlash(quote.messageId);
    setTimeout(() => setFlash((f) => (f === quote.messageId ? null : f)), 1500);
  };

  // Sends what's written with the photos or video waiting above the composer, as one message.
  const send = async () => {
    if (editingNow) return saveEdit(editingNow);
    const t = text.trim();
    const picked = staged;
    if ((!t && picked.length === 0) || sending) return;
    setSending(true);
    const prepared: PreparedItem[] = [];
    try {
      // Same pipeline as posts: metadata removed, then a size-locked upload.
      for (const m of picked) prepared.push(await prepare(m));
      const uploaded = await upload(prepared);
      await sendMessage(account, conv.groupId, t, uploaded, replyingTo?.messageId);
      discardPicked(picked);
      setStaged([]);
      setText('');
      setReplying(null);
      list.current?.scrollToOffset({ offset: 0, animated: true });
    } catch (e) {
      showAlert('Couldn’t send', e instanceof Error ? e.message : 'Check your connection and try again.');
    } finally {
      discardPrepared(prepared);
      setSending(false);
    }
  };

  // The microphone (owner 2026-12-01): Circlo's own page explains it before the system asks, as for notifications.
  const record = async () => {
    const answer = await ensureMicrophone();
    if (answer === 'granted') setRecording(true);
    else if (answer === 'blocked')
      showAlert(
        'Microphone is off for Circlo',
        Platform.OS === 'web'
          ? 'To record voice messages, allow the microphone for this site in your browser’s settings.'
          : 'To record voice messages, turn on the microphone for Circlo in Settings.',
        Platform.OS === 'web'
          ? [{ text: 'OK' }]
          : [
              { text: 'Not now', style: 'cancel' },
              { text: 'Open Settings', onPress: () => void Linking.openSettings() },
            ],
      );
  };

  // A voice message is one recording and nothing else (it can still answer a message).
  const sendVoice = async (rec: { uri: string; durationMs: number }) => {
    setRecording(false);
    setSending(true);
    try {
      const voice = await uploadVoice(rec.uri, rec.durationMs);
      await sendMessage(account, conv.groupId, '', [voice], replyingTo?.messageId);
      setReplying(null);
      list.current?.scrollToOffset({ offset: 0, animated: true });
    } catch (e) {
      showAlert('Couldn’t send', e instanceof Error ? e.message : 'Check your connection and try again.');
    } finally {
      setSending(false);
    }
  };

  const attach = async () => {
    const res = await ImagePicker.launchImageLibraryAsync({
      // With photos already waiting, only more photos (up to 4 in all); otherwise photos or one video.
      mediaTypes: staged.length ? ['images'] : ['images', 'videos'],
      allowsMultipleSelection: true,
      selectionLimit: MAX_IMAGES - staged.length,
      exif: false,
      quality: 1,
      // Animated GIFs as they are: iPhone without transcoding; Android needs quality 1 and no editing.
      preferredAssetRepresentationMode: ImagePicker.UIImagePickerPreferredAssetRepresentationMode.Current,
    });
    if (res.canceled) return;
    const picked: PickedMedia[] = res.assets.map((a) => ({
      uri: a.uri,
      type: a.type === 'video' ? 'video' : 'image',
      width: a.width,
      height: a.height,
      durationMs: a.duration ?? undefined,
      mimeType: a.mimeType ?? undefined,
    }));
    stage(picked);
  };

  // The page before the oldest message on screen.
  const more = () => {
    if (!conv.hasOlder || older === 'loading') return;
    setOlder('loading');
    loadOlder(account, conv.groupId).then(
      () => setOlder('idle'),
      () => setOlder('error'),
    );
  };

  // A closed chat (no longer connected, owner 2026-12-03) keeps what was said but takes nothing new.
  const canSend = conv.active && !conv.closed;
  // With nothing written or attached, send is a microphone, where this device can record (not while editing).
  const mic = canSend && !editingNow && !text.trim() && !staged.length && canRecordVoice();
  const canAddMore = !editingNow && !staged.some((m) => m.type === 'video') && staged.length < MAX_IMAGES;
  // A message's words may go when it has photos; one with only words needs some.
  const nothingToSend = editingNow ? !text.trim() && !editingNow.media.length : !text.trim() && !staged.length;

  // Picked or pasted photos wait above the composer, so a message can go with them: up to 4 photos, or one video.
  const stage = (picked: PickedMedia[]) => {
    if (!canSend || sending) return discardPicked(picked);
    const video = picked.find((p) => p.type === 'video');
    if (video) {
      discardPicked([...staged, ...picked.filter((p) => p !== video)]);
      setStaged([video]);
      return;
    }
    const { media, dropped } = addPasted(staged, picked, MAX_IMAGES);
    if (dropped.length) {
      discardPicked(dropped);
      showToast(`A message can have up to ${MAX_IMAGES} photos, or one video.`);
    }
    setStaged(media);
  };
  const unstage = (index: number) => {
    discardPicked([staged[index]]);
    setStaged(staged.filter((_, i) => i !== index));
  };

  // Long press: copy its words; delete a message for me (anyone's, owner 2026-12-11), or my own for everyone; report it or block them.
  const couldntDelete = () => showAlert('Couldn’t delete', 'Check your connection and try again.');
  const messageMenu = (msg: ChatMessage) => {
    const name = memberName(conv, msg.senderUser, account);
    const person = conv.people[msg.senderUser];
    const block = () =>
      showAlert(`Block ${name}?`, 'You’ll stop being connected. They can’t send you requests or see anything new you post, and their messages are hidden. They aren’t told.', [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Block', style: 'destructive', onPress: () => blockUser(account, msg.senderUser, person?.name, person?.handle).catch(() => showAlert('Couldn’t block', 'Check your connection and try again.')) },
      ]);
    showAlert('Message', undefined, [
      ...(canSend ? [{ text: 'Reply', onPress: () => reply(msg) }] : []),
      ...(textBubble(msg) ? copyAction(msg.text) : []),
      ...(canSend && canEditMessage(msg) ? [{ text: 'Edit', onPress: () => startEditing(msg) }] : []),
      { text: 'Delete for me', style: 'destructive' as const, onPress: () => deleteForMe(conv.groupId, msg).catch(couldntDelete) },
      ...(msg.mine ? [{ text: 'Delete for everyone', style: 'destructive' as const, onPress: () => deleteMessage(conv.groupId, msg).catch(couldntDelete) }] : []),
      ...(!msg.mine
        ? [{ text: 'Report message', style: 'destructive' as const, onPress: () => router.push({ pathname: '/report/[id]', params: { id: msg.messageId, kind: 'message', chat: conv.groupId } }) }]
        : []),
      ...(!msg.mine ? [{ text: `Block ${name}`, style: 'destructive' as const, onPress: block }] : []),
      { text: 'Cancel', style: 'cancel' },
    ]);
  };

  // Phones always show a message's "…"; the web only while it is under the pointer.
  const menuShown = (msg: ChatMessage) => Platform.OS !== 'web' || hovered === msg.messageId;

  return (
    <SafeAreaView edges={['bottom']} className="flex-1 bg-surface dark:bg-surface-dark">
      <PasteListener onImages={stage} />
      {groupCall ? <GroupCallBar call={groupCall} onJoin={() => void startGroupCall(conv.groupId, title, groupCall.video).then((p) => p && showAlert('Call', p))} /> : null}
      <View className="flex-1">
        <FlatList
          ref={list}
          testID="chat-messages"
          data={data}
          inverted
          keyExtractor={(r) => r.key}
          contentContainerClassName="gap-1 px-3 py-3"
          // Reading further back, a new message doesn't move what I'm reading; near the newest it comes into view.
          maintainVisibleContentPosition={{ minIndexForVisible: 0, autoscrollToTopThreshold: 80 }}
          onEndReached={() => {
            if (older === 'idle') more();
          }}
          onEndReachedThreshold={0.5}
          ListFooterComponent={
            older === 'loading' ? <Spinner className="py-3" /> : older === 'error' ? <LoadFailed message="Couldn’t load earlier messages." onRetry={more} /> : undefined
          }
          // Rows far off screen haven't been measured yet: get near the message first, then scroll to it.
          onScrollToIndexFailed={(info) => {
            list.current?.scrollToOffset({ offset: info.averageItemLength * info.index, animated: false });
            setTimeout(() => list.current?.scrollToIndex({ index: info.index, animated: true, viewPosition: 0.5 }), 100);
          }}
          ListEmptyComponent={
            conv.loaded ? (
              conv.active && !conv.closed ? (
                <Text className="py-10 text-center text-muted dark:text-muted-dark">Say hello. Only the people in this chat can see it.</Text>
              ) : undefined
            ) : status === 'error' ? (
              <LoadFailed message="Couldn’t load this chat." onRetry={retry} />
            ) : (
              <ChatSkeleton />
            )
          }
          renderItem={({ item }) =>
            item.kind === 'day' ? (
              <Text className="py-2 text-center text-xs text-muted dark:text-muted-dark">{item.label}</Text>
            ) : (
              // A visible "…" beside each bubble (on the inner side) opens the same menu as a long-press; on phones a
              // swipe to the right replies too.
              <SwipeToReply enabled={canSend} onReply={() => reply(item.msg)} color={palette.muted}>
                {/* On the web the "…" shows only while the pointer is over the message (impeccable audit 2026-12-11);
                    it's still there for the keyboard and screen readers. Phones always show it. */}
                <Pressable
                  accessible={false}
                  onHoverIn={() => setHovered(item.msg.messageId)}
                  onHoverOut={() => setHovered((h) => (h === item.msg.messageId ? null : h))}
                  className={`max-w-[85%] flex-row items-center gap-1 rounded-2xl ${item.msg.mine ? 'self-end' : 'self-start'} ${flash === item.msg.messageId ? 'bg-primary-soft dark:bg-primary-soft-dark' : ''}`}>
                  {item.msg.mine ? <MessageMenuButton onPress={() => messageMenu(item.msg)} color={palette.muted} shown={menuShown(item.msg)} /> : null}
                  {!item.msg.mine ? (
                    // Their photo beside the last message of each run (X style), opening their profile; a gap of the
                    // same width beside the others keeps their bubbles in line.
                    item.lastOfRun ? (
                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel={`${nameOf(item.msg.senderUser)}’s profile`}
                        onPress={() => openProfile(account, item.msg.senderUser)}
                        className={`self-end active:opacity-70 ${textBubble(item.msg) ? '' : 'mb-[18px]'}`}>
                        <Avatar size="sm" id={item.msg.senderUser} name={nameOf(item.msg.senderUser)} uri={conv.people[item.msg.senderUser]?.avatarUrl} />
                      </Pressable>
                    ) : (
                      <View className="w-8" />
                    )
                  ) : null}
                  <Pressable
                    onLongPress={() => messageMenu(item.msg)}
                    className="shrink">
                    {item.showName ? <Text className="px-2 pb-0.5 text-xs text-muted dark:text-muted-dark">{memberName(conv, item.msg.senderUser, account)}</Text> : null}
                    {item.msg.replyTo ? <Quote quote={item.msg.replyTo} nameOf={nameOf} mine={item.msg.mine} onPress={() => jump(item.msg.replyTo!)} /> : null}
                    {item.msg.call ? (
                      <CallRow call={item.msg.call} mine={item.msg.mine} group={groupChat} onCallBack={callsOn && canSend && conv.members.length === 1 ? () => call(item.msg.call!.video) : undefined} />
                    ) : item.msg.media[0]?.type === 'audio' ? (
                      <View className="mb-1">
                        <VoiceMessage
                          messageId={item.msg.messageId}
                          url={item.msg.media[0].url}
                          durationMs={item.msg.media[0].durationMs ?? 0}
                          mine={item.msg.mine}
                        />
                      </View>
                    ) : sharedPost(item.msg) ? (
                      // A post sent with Send via Chat: its card, as I may see it.
                      <View className="mb-1">
                        <SharedPostCard account={account} postId={sharedPost(item.msg)!} mine={item.msg.mine} />
                      </View>
                    ) : item.msg.media.length ? (
                      <View className="mb-1 w-64">
                        <MediaGrid
                          media={item.msg.media}
                          onPress={(i) => {
                            openViewer(item.msg.media.filter((m) => m.type === 'image'), i);
                            router.push('/viewer');
                          }}
                        />
                      </View>
                    ) : null}
                    {textBubble(item.msg) ? (
                      // The time sits inside the bubble, after the words (WhatsApp style, owner 2026-12-09): on the
                      // last line when there's room, else on a line of its own at the bubble's end.
                      <View
                        className={`flex-row flex-wrap items-end gap-x-2 rounded-2xl px-3 py-1.5 ${item.msg.mine ? 'rounded-br-md bg-primary dark:bg-primary-dark' : 'rounded-bl-md bg-surface-raised dark:bg-surface-raised-dark'}`}>
                        <ContentText
                          text={item.msg.text}
                          className={item.msg.mine ? 'text-base text-on-primary dark:text-on-primary-dark' : 'text-base text-ink dark:text-ink-dark'}
                          linkClassName={item.msg.mine ? 'font-semibold text-on-primary dark:text-on-primary-dark' : undefined}
                        />
                        {/* Full strength on my blue bubbles: 80% was 4.4:1 (impeccable audit 2026-12-11). */}
                        <Text className={`ml-auto pt-1 text-[11px] ${item.msg.mine ? 'text-on-primary dark:text-on-primary-dark' : 'text-muted dark:text-muted-dark'}`}>
                          {sentLabel(item.msg)}
                        </Text>
                      </View>
                    ) : (
                      // Photos, voice messages and calls have it just under them.
                      <Text className={`px-2 pt-0.5 text-[11px] text-muted dark:text-muted-dark ${item.msg.mine ? 'text-right' : ''}`}>{sentLabel(item.msg)}</Text>
                    )}
                  </Pressable>
                  {!item.msg.mine ? <MessageMenuButton onPress={() => messageMenu(item.msg)} color={palette.muted} shown={menuShown(item.msg)} /> : null}
                </Pressable>
              </SwipeToReply>
            )
          }
        />
        {editingNow ? (
          <View className="flex-row items-center gap-3 border-t border-border px-4 py-2 dark:border-border-dark">
            <Icon name="pencil-outline" size={18} color={palette.muted} />
            <View className="flex-1">
              <Text className="text-xs font-bold text-primary dark:text-primary-dark">Editing message</Text>
              <Text numberOfLines={1} system={usesSystemFont(editingNow.text)} className="text-sm text-muted dark:text-muted-dark">
                {editingNow.text || 'Photos'}
              </Text>
            </View>
            <Pressable accessibilityRole="button" accessibilityLabel="Stop editing" hitSlop={10} onPress={stopEditing} className="p-1 active:opacity-60">
              <Icon name="close" size={20} color={palette.muted} />
            </Pressable>
          </View>
        ) : replyingTo ? (
          <ReplyingBar quote={quoteOf(replyingTo)} nameOf={(u) => (u === account.userId ? 'yourself' : nameOf(u))} onCancel={() => setReplying(null)} color={palette.muted} />
        ) : null}
        {staged.length ? (
          <ScrollView horizontal keyboardShouldPersistTaps="handled" className="shrink-0 grow-0 border-t border-border dark:border-border-dark" contentContainerClassName="gap-2 px-3 pt-3">
            {staged.map((m, i) => (
              <View key={m.uri} className="relative">
                <Image source={{ uri: m.uri }} className="h-32 w-32 rounded-xl bg-surface-raised dark:bg-surface-raised-dark" contentFit="cover" />
                {m.type === 'video' ? (
                  <View className="absolute bottom-1 left-1 rounded-full bg-black/60 px-2 py-0.5">
                    <Icon name="videocam" size={12} color="#FFFFFF" />
                  </View>
                ) : null}
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={m.type === 'video' ? 'Remove video' : `Remove photo ${i + 1}`}
                  disabled={sending}
                  onPress={() => unstage(i)}
                  hitSlop={6}
                  className="absolute right-1 top-1 h-6 w-6 items-center justify-center rounded-full bg-black/60">
                  <Icon name="close" size={14} color="#FFFFFF" />
                </Pressable>
              </View>
            ))}
          </ScrollView>
        ) : null}
        {conv.closed ? (
          <Text className="border-t border-border px-5 py-4 text-center text-muted dark:border-border-dark dark:text-muted-dark">{NOT_CONNECTED}</Text>
        ) : recording ? (
          <VoiceRecorderBar onSend={sendVoice} onCancel={() => setRecording(false)} />
        ) : (
          <View className={`flex-row items-end gap-2 px-3 py-2 ${staged.length ? '' : 'border-t border-border dark:border-border-dark'}`}>
            <Pressable accessibilityRole="button" accessibilityLabel="Attach photos or video" disabled={!canSend || sending || !canAddMore} onPress={attach} className={`h-10 w-10 items-center justify-center ${!canSend || sending || !canAddMore ? 'opacity-40' : ''}`}>
              <Icon name="image-outline" size={24} color={palette.primary} />
            </Pressable>
            <PasteImageButton onImages={stage} disabled={!canSend || sending || !canAddMore} className="h-10 w-10 items-center justify-center" />
            <TextInput
              ref={input}
              accessibilityLabel="Message"
              editable={canSend}
              multiline
              placeholder={!conv.active ? 'You’re no longer in this chat' : staged.length ? 'Add a message' : 'Start a message'}
              placeholderTextColor={palette.muted}
              value={text}
              onChangeText={setText}
              maxLength={4000}
              system={usesSystemFont(text)}
              className={`max-h-28 flex-1 rounded-2xl bg-surface-raised px-4 py-2 text-base text-ink dark:bg-surface-raised-dark dark:text-ink-dark ${textDirection(text) === 'rtl' ? 'text-right' : ''}`}
            />
            {mic && !sending ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Record a voice message"
                onPress={() => void record()}
                className="h-10 w-10 items-center justify-center rounded-full bg-primary dark:bg-primary-dark">
                <Icon name="mic" size={20} color={palette.onPrimary} />
              </Pressable>
            ) : (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={editingNow ? 'Save message' : 'Send message'}
                disabled={!canSend || nothingToSend || sending}
                onPress={() => send()}
                className={`h-10 w-10 items-center justify-center rounded-full ${!canSend || nothingToSend ? 'bg-border dark:bg-border-dark' : 'bg-primary dark:bg-primary-dark'}`}>
                {sending ? (
                  <Spinner tone="onPrimary" />
                ) : (
                  <Icon name={editingNow ? 'checkmark' : 'arrow-up'} size={20} color={!canSend || nothingToSend ? palette.muted : palette.onPrimary} />
                )}
              </Pressable>
            )}
          </View>
        )}
      </View>
      <KeyboardSpacer />

      <Modal visible={members} transparent animationType="slide" onRequestClose={() => (dialogOpen() ? dismissDialog() : setMembers(false))}>
        {/* The whole window dims (on a wide screen too); the panel sits in the app's column. */}
        <View className="flex-1 bg-black/40">
          <Pressable accessibilityLabel="Close" className="flex-1" onPress={() => setMembers(false)} />
          <View className="max-h-[70%] gap-1 rounded-t-3xl bg-surface web:w-full web:max-w-[600px] web:self-center pb-8 pt-4 dark:bg-surface-dark">
            <Text className="px-5 pb-2 text-xl font-bold text-ink dark:text-ink-dark">People</Text>
            {/* The group's name, which its owner changes (owner 2026-12-08); empty goes back to the people's names. */}
            {conv.active && ownsGroup(conv, account.userId) ? (
              naming === null ? (
                <Pressable accessibilityRole="button" accessibilityLabel="Change the group's name" onPress={() => setNaming(conv.name ?? '')} className="flex-row items-center gap-3 px-5 py-2 active:opacity-60">
                  <Icon name="pencil-outline" size={18} color={palette.muted} />
                  <Text numberOfLines={1} className="flex-1 text-base text-ink dark:text-ink-dark">
                    {conv.name || 'Name this group'}
                  </Text>
                </Pressable>
              ) : (
                <View className="flex-row items-center gap-2 px-5 py-2">
                  <TextInput
                    accessibilityLabel="Group name"
                    autoFocus
                    value={naming}
                    onChangeText={setNaming}
                    maxLength={50}
                    placeholder={chatTitle(names)}
                    placeholderTextColor={palette.muted}
                    className="flex-1 rounded-2xl bg-surface-raised px-4 py-2 text-base text-ink dark:bg-surface-raised-dark dark:text-ink-dark"
                  />
                  <Pressable
                    accessibilityRole="button"
                    onPress={() =>
                      renameGroup(conv.groupId, naming).then(
                        () => setNaming(null),
                        () => showAlert('Couldn’t rename', 'Check your connection and try again.'),
                      )
                    }
                    className="px-2 py-2 active:opacity-60">
                    <Text className="font-bold text-primary dark:text-primary-dark">Save</Text>
                  </Pressable>
                  <Pressable accessibilityRole="button" accessibilityLabel="Cancel renaming" hitSlop={8} onPress={() => setNaming(null)} className="p-1 active:opacity-60">
                    <Icon name="close" size={18} color={palette.muted} />
                  </Pressable>
                </View>
              )
            ) : null}
            {[account.userId, ...conv.members].map((u) => (
              <View key={u} className="flex-row items-center gap-3 px-5 py-2">
                <Avatar size="sm" id={u} name={memberName(conv, u, account, me?.name)} uri={u === account.userId ? me?.avatarUrl : conv.people[u]?.avatarUrl} />
                <Text className="flex-1 text-base text-ink dark:text-ink-dark">{u === account.userId ? 'You' : memberName(conv, u, account)}</Text>
                {u === conv.ownerId ? <Text className="text-sm text-muted dark:text-muted-dark">Owner</Text> : null}
                {/* Only the group's owner removes people (owner 2026-12-03). */}
                {u !== account.userId && conv.active && ownsGroup(conv, account.userId) ? (
                  <Pressable
                    accessibilityRole="button"
                    onPress={() =>
                      showAlert('Remove from chat?', 'They won’t be able to read anything sent after this.', [
                        { text: 'Cancel', style: 'cancel' },
                        { text: 'Remove', style: 'destructive', onPress: () => removePerson(account, conv.groupId, u).catch((e) => showAlert('Couldn’t remove', String(e))) },
                      ])
                    }>
                    <Text className="font-semibold text-danger dark:text-danger-dark">Remove</Text>
                  </Pressable>
                ) : null}
              </View>
            ))}
            {conv.active ? (
              <Pressable
                accessibilityRole="button"
                onPress={() => {
                  setMembers(false);
                  router.push({ pathname: '/new-message', params: { group: conv.groupId, exclude: conv.members.join(',') } });
                }}
                className="mx-5 mt-3 items-center rounded-full border border-primary py-3 dark:border-primary-dark">
                <Text className="font-bold text-primary dark:text-primary-dark">Add people</Text>
              </Pressable>
            ) : null}
            {conv.active ? (
              <Pressable
                accessibilityRole="button"
                onPress={() =>
                  showAlert('Leave this group?', 'You won’t see new messages, and it disappears from your inbox.', [
                    { text: 'Cancel', style: 'cancel' },
                    {
                      text: 'Leave',
                      style: 'destructive',
                      onPress: () =>
                        removePerson(account, conv.groupId, account.userId).then(
                          () => {
                            setMembers(false);
                            router.back();
                          },
                          () => showAlert('Couldn’t leave', 'Check your connection and try again.'),
                        ),
                    },
                  ])
                }
                className="mx-5 mt-2 items-center py-3">
                <Text className="font-bold text-danger dark:text-danger-dark">Leave group</Text>
              </Pressable>
            ) : null}
          </View>
          {/* Dialogs opened from this sheet show inside it, not as a second Modal. */}
          <DialogHost inline />
        </View>
      </Modal>
      <ActionSheet actions={sheet} onClose={() => setSheet(null)} />
    </SafeAreaView>
  );
}

/** The quoted message above a reply: who wrote it and its first lines; tapping it shows that message. */
/** Whether a message has words to show in a bubble (a call's message is drawn as its own row). */
function textBubble(msg: ChatMessage): boolean {
  return !!msg.text && !msg.call && !sharedPost(msg);
}

/** The post a message shares, when it's only a post's link (Send via Chat). */
function sharedPost(msg: ChatMessage): string | null {
  return msg.call || msg.media.length ? null : sharedPostId(msg.text);
}

/** "9:41 AM", or "Edited 9:41 AM" (the time it was sent). */
function sentLabel(msg: ChatMessage): string {
  return `${msg.editedAtMs ? 'Edited ' : ''}${clockTime(msg.createdAtMs)}`;
}

function Quote({ quote, nameOf, mine, onPress }: { quote: ChatQuote; nameOf: (userId: string) => string; mine: boolean; onPress: () => void }) {
  const palette = usePalette();
  const { who, what } = quoteLines(quote, nameOf);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={who ? `Reply to ${who}: ${what}` : what}
      disabled={!quote.available}
      onPress={onPress}
      // A quiet line above the bubble, not a second bubble with a coloured bar (impeccable audit 2026-12-11).
      className={`mb-0.5 max-w-full gap-0.5 px-2 pt-1 active:opacity-70 ${mine ? 'items-end self-end' : 'items-start self-start'}`}>
      {who ? (
        <View className="flex-row items-center gap-1">
          <Icon name="arrow-undo-outline" size={12} color={palette.muted} />
          <Text className="text-xs font-semibold text-muted dark:text-muted-dark">{who}</Text>
        </View>
      ) : null}
      <Text
        numberOfLines={2}
        system={usesSystemFont(what)}
        className={`rounded-xl bg-surface-raised px-3 py-1.5 text-sm text-muted dark:bg-surface-raised-dark dark:text-muted-dark ${who ? '' : 'italic'}`}>
        {what}
      </Text>
    </Pressable>
  );
}

/** Above the composer while writing a reply: which message it answers, and a way to stop replying. */
function ReplyingBar({ quote, nameOf, onCancel, color }: { quote: ChatQuote; nameOf: (userId: string) => string; onCancel: () => void; color: string }) {
  const { who, what } = quoteLines(quote, nameOf);
  return (
    <View className="flex-row items-center gap-3 border-t border-border px-4 py-2 dark:border-border-dark">
      <Icon name="arrow-undo-outline" size={18} color={color} />
      <View className="flex-1">
        <Text className="text-xs font-bold text-primary dark:text-primary-dark">Replying to {who}</Text>
        <Text numberOfLines={1} system={usesSystemFont(what)} className="text-sm text-muted dark:text-muted-dark">
          {what}
        </Text>
      </View>
      <Pressable accessibilityRole="button" accessibilityLabel="Cancel reply" hitSlop={10} onPress={onCancel} className="p-1 active:opacity-60">
        <Icon name="close" size={20} color={color} />
      </Pressable>
    </View>
  );
}

function MessageMenuButton({ onPress, color, shown }: { onPress: () => void; color: string; shown: boolean }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="Message options"
      hitSlop={10}
      onPress={onPress}
      className={`px-1 py-2 active:opacity-60 focus:opacity-100 ${shown ? '' : 'opacity-0'}`}>
      <Icon name="ellipsis-horizontal" size={16} color={color} />
    </Pressable>
  );
}
