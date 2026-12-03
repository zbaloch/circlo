import type { SheetAction } from '@/components/action-sheet';
import { showAlert } from '@/lib/dialog';
import type { StoredAccount } from '@/lib/keystore';
import { chatActions, clearChat, deleteChat, removePerson, type Conversation } from '@/lib/messaging';

/**
 * What I can do with a whole chat (owner 2026-12-03), for the inbox's long press and a chat's ⋯: a 1:1 chat is deleted
 * for me only; in a group I clear it for me or leave, and its owner deletes it for everyone. Each asks first, saying who
 * loses what. `onPeople` adds "People" (in a chat); `onGone` runs once the chat is no longer mine.
 */
export function chatMenu({
  conv,
  account,
  title,
  onPeople,
  onGone,
}: {
  conv: Conversation;
  account: StoredAccount;
  title: string;
  onPeople?: () => void;
  onGone?: () => void;
}): SheetAction[] {
  const gone = () => onGone?.();
  const failed = (what: string) => () => showAlert(`Couldn’t ${what}`, 'Check your connection and try again.');
  const cancel = { text: 'Cancel', style: 'cancel' as const };
  const out: SheetAction[] = [];
  if (onPeople && conv.members.length > 1) out.push({ label: 'People', onPress: onPeople });
  for (const action of chatActions(conv, account.userId)) {
    if (action === 'delete') {
      out.push({
        label: 'Delete chat',
        destructive: true,
        onPress: () =>
          showAlert('Delete this chat?', `Its messages are deleted for you. ${title} still has them.`, [
            cancel,
            { text: 'Delete', style: 'destructive', onPress: () => void deleteChat(conv.groupId).then(gone, failed('delete it')) },
          ]),
      });
    } else if (action === 'clear') {
      out.push({
        label: 'Clear chat',
        onPress: () =>
          showAlert('Clear this chat?', 'Its messages are deleted for you. Everyone else still has them, and you’ll see what’s sent next.', [
            cancel,
            { text: 'Clear', style: 'destructive', onPress: () => void clearChat(conv.groupId).catch(failed('clear it')) },
          ]),
      });
    } else if (action === 'leave') {
      out.push({
        label: 'Leave group',
        destructive: true,
        onPress: () =>
          showAlert('Leave this group?', 'You won’t see new messages, and it disappears from your inbox.', [
            cancel,
            { text: 'Leave', style: 'destructive', onPress: () => void removePerson(account, conv.groupId, account.userId).then(gone, failed('leave')) },
          ]),
      });
    } else {
      out.push({
        label: 'Delete group',
        destructive: true,
        onPress: () =>
          showAlert(`Delete ${title} for everyone?`, 'All its messages, photos and voice messages are deleted for everyone in it, and it leaves their inboxes.', [
            cancel,
            { text: 'Delete for everyone', style: 'destructive', onPress: () => void deleteChat(conv.groupId).then(gone, failed('delete it')) },
          ]),
      });
    }
  }
  return out;
}
