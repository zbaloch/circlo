import { chatActions, clearChat, conversationsSnapshot, deleteChat, syncMessaging, startChat, clearMessaging } from '@/lib/messaging';

// Owner 2026-12-03: delete a 1:1 chat (for me only), clear a chat (for me), and a group's owner deletes it for everyone.
const mockGet = jest.fn();
const mockPost = jest.fn();
const mockDelete = jest.fn();
jest.mock('@/api/client', () => ({
  api: {
    GET: (...a: unknown[]) => mockGet(...a),
    POST: (...a: unknown[]) => mockPost(...a),
    DELETE: (...a: unknown[]) => mockDelete(...a),
  },
  ok: (r: { data: unknown }) => r.data,
}));
jest.mock('@/lib/delivered', () => ({ clearDelivered: jest.fn(async () => {}) }));

const account = { userId: 'me', handle: 'me' } as never;
const person = (id: string) => ({ userId: id, name: id.toUpperCase(), username: id, avatarUrl: null });
const msg = (seq: number) => ({ seq, messageId: `m${seq}`, senderId: 'bo', text: `hi ${seq}`, media: [], createdAt: '2026-12-03T10:00:00Z' });
const chat = (id: string, members: string[], extra: object = {}) => ({
  chatId: id,
  name: null,
  members: members.map(person),
  lastMessage: msg(2),
  unread: 1,
  readSeq: 1,
  updatedAt: '2026-12-03T10:00:00Z',
  ownerId: 'me',
  ...extra,
});

describe('what I can do with a whole chat', () => {
  it('a 1:1 chat: delete it (for me); a group: clear it or leave, and its owner deletes it for everyone', () => {
    expect(chatActions({ members: ['bo'], ownerId: 'bo', active: true }, 'me')).toEqual(['delete']);
    expect(chatActions({ members: ['bo', 'cy'], ownerId: 'bo', active: true }, 'me')).toEqual(['clear', 'leave']);
    expect(chatActions({ members: ['bo', 'cy'], ownerId: 'me', active: true }, 'me')).toEqual(['clear', 'leave', 'deleteGroup']);
    // A chat I'm no longer in has nothing left to do.
    expect(chatActions({ members: ['bo', 'cy'], ownerId: 'me', active: false }, 'me')).toEqual([]);
  });
});

describe('deleting and clearing', () => {
  beforeEach(async () => {
    jest.clearAllMocks();
    clearMessaging();
    mockGet.mockResolvedValue({ data: [chat('one', ['bo']), chat('trip', ['bo', 'cy'], { name: 'Trip' })] });
    await syncMessaging(account);
  });

  it('deleting a chat takes it out of my inbox at once', async () => {
    mockDelete.mockResolvedValue({ data: { status: 'deleted' } });
    await deleteChat('one');
    expect(mockDelete).toHaveBeenCalledWith('/v1/chats/{chatId}', { params: { path: { chatId: 'one' } } });
    expect(conversationsSnapshot().map((c) => c.groupId)).toEqual(['trip']);
  });

  it('clearing a chat keeps it, empty and read', async () => {
    mockPost.mockResolvedValue({ data: { status: 'cleared' } });
    await clearChat('trip');
    expect(mockPost).toHaveBeenCalledWith('/v1/chats/{chatId}/clear', { params: { path: { chatId: 'trip' } } });
    const trip = conversationsSnapshot().find((c) => c.groupId === 'trip')!;
    expect(trip).toMatchObject({ messages: [], lastMessage: undefined, unread: 0, loaded: true, hasOlder: false });
  });

  it('a chat that’s gone from the server (deleted by its owner, or left) leaves the inbox; one that’s open stays, as no longer mine', async () => {
    mockGet.mockResolvedValueOnce({ data: [] });
    await syncMessaging(account, 'trip');
    expect(conversationsSnapshot().map((c) => [c.groupId, c.active])).toEqual([['trip', false]]);
    mockGet.mockResolvedValueOnce({ data: [] });
    await syncMessaging(account);
    expect(conversationsSnapshot()).toEqual([]);
  });

  it('knows the owner of a group', async () => {
    mockPost.mockResolvedValue({ data: chat('new', ['bo', 'cy'], { ownerId: 'bo' }) });
    await startChat(account, ['bo', 'cy']);
    expect(conversationsSnapshot().find((c) => c.groupId === 'new')?.ownerId).toBe('bo');
  });
});
