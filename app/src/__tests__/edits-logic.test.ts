import { applyEdits, canEditMessage, validatePostEdit } from '@/lib/edits';
import { fromChatRowForTest, fromMessageRow, type ChatMessage } from '@/lib/messaging';
import { fromRow } from '@/lib/posts';
import { fromReplyRow } from '@/lib/thread';

jest.mock('expo-file-system', () => ({}));
jest.mock('expo-image-manipulator', () => ({}));
jest.mock('expo-video-thumbnails', () => ({}));
jest.mock('@/api/client', () => ({}));

const msg = (seq: number, text: string, more: Partial<ChatMessage> = {}): ChatMessage => ({
  seq,
  messageId: `m${seq}`,
  senderUser: 'me',
  text,
  media: [],
  createdAtMs: seq,
  mine: true,
  ...more,
});

// Owner 2026-12-08: "Users should be able to update their posts including chat messages".
describe('editing what I wrote', () => {
  it('reads when a post, a reply or a message was edited', () => {
    const post = fromRow(
      {
        postId: 'p', authorId: 'me', author: { userId: 'me', name: 'Me', username: 'me' }, text: 'hi', createdAt: '2026-12-01T10:00:00Z',
        media: [], replyCount: 0, likeCount: 0, likedByMe: false, editedAt: '2026-12-02T10:00:00Z',
      } as never,
      'me',
    );
    expect(post.editedAtMs).toBe(Date.parse('2026-12-02T10:00:00Z'));
    const reply = fromReplyRow(
      { replyId: 'r', authorId: 'me', author: { userId: 'me', name: 'Me', username: 'me' }, text: 'x', createdAt: '2026-12-01T10:00:00Z', likeCount: 0, likedByMe: false, editedAt: null } as never,
      'me',
    );
    expect(reply.editedAtMs).toBeNull();
    const m = fromMessageRow({ seq: 1, messageId: 'm', senderId: 'me', text: 'x', media: [], createdAt: '2026-12-01T10:00:00Z', editedAt: '2026-12-01T11:00:00Z', editSeq: 3 }, 'me');
    expect(m.editedAtMs).toBe(Date.parse('2026-12-01T11:00:00Z'));
  });

  it('keeps the edit count a chat has had, and what this device has caught up with', () => {
    const row = { chatId: 'c', members: [], unread: 0, readSeq: 0, updatedAt: '2026-12-01T10:00:00Z', editSeq: 4 };
    const fresh = fromChatRowForTest(row as never, 'me');
    expect(fresh).toMatchObject({ editSeq: 4, editsSeen: undefined });
    expect(fromChatRowForTest(row as never, 'me', { ...fresh, editsSeen: 2 })).toMatchObject({ editSeq: 4, editsSeen: 2 });
  });

  it('a post’s words follow the same rules as when it was made', () => {
    expect(validatePostEdit({ media: [], shelf: null, importedFrom: null }, '  ')).toBeTruthy();
    expect(validatePostEdit({ media: [{} as never], shelf: null, importedFrom: null }, '')).toBeNull();
    expect(validatePostEdit({ media: [], shelf: null, importedFrom: null }, 'x'.repeat(1501))).toBeTruthy();
    expect(validatePostEdit({ media: [], shelf: null, importedFrom: 'instagram' }, 'x'.repeat(3000))).toBeNull();
    expect(validatePostEdit({ media: [], shelf: null, importedFrom: null }, 'fixed the typo')).toBeNull();
  });

  it('only my own messages with words or photos can be edited: not a voice message or a call', () => {
    expect(canEditMessage(msg(1, 'hi'))).toBe(true);
    expect(canEditMessage(msg(1, 'hi', { mine: false }))).toBe(false);
    expect(canEditMessage(msg(1, 'Voice call · 4:12', { call: { outcome: 'answered', seconds: 252, video: false } }))).toBe(false);
    expect(canEditMessage(msg(1, '', { media: [{ type: 'audio' } as never] }))).toBe(false);
    expect(canEditMessage(msg(1, '', { media: [{ type: 'image' } as never] }))).toBe(true);
  });

  it('puts edited messages in place of the ones loaded, without adding ones that aren’t', () => {
    const loaded = [msg(5, 'see you at 7'), msg(6, 'at the cafe')];
    const edited = [msg(5, 'see you at 8', { editedAtMs: 99 }), msg(2, 'an old one, not loaded', { editedAtMs: 99 })];
    expect(applyEdits(loaded, edited).map((m) => m.text)).toEqual(['see you at 8', 'at the cafe']);
  });
});
