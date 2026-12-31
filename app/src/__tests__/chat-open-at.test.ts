import { clearMessaging, loadBackTo, syncMessaging } from '@/lib/messaging';

// A chat of 700 messages, of which 100 is deleted.
const mockGet = jest.fn(async (path: string, { params }: { params: { query: { before?: number; limit?: number } } }) => {
  if (path === '/v1/chats') return [{ chatId: 'c', name: null, members: [], lastMessage: null, unread: 0, readSeq: 0, updatedAt: '2026-01-01T00:00:00Z', editSeq: 0 }];
  const { before = 701, limit = 100 } = params.query;
  const seqs = Array.from({ length: 700 }, (_, i) => i + 1).filter((s) => s < before && s !== 100).slice(-limit);
  return seqs.map((seq) => ({ seq, messageId: `m${seq}`, senderId: 'a', text: `${seq}`, media: [], createdAt: '2026-01-01T00:00:00Z' }));
});
jest.mock('@/api/client', () => ({ api: { GET: (...a: [string, never]) => mockGet(...a) }, ApiError: class extends Error {}, ok: (r: unknown) => r }));

const me = { userId: 'me' } as never;

describe('opening a chat at a message found in Search', () => {
  beforeEach(async () => {
    await clearMessaging();
    await syncMessaging(me, 'c');
    mockGet.mockClear();
  });

  it('is there already among the latest', async () => {
    expect(await loadBackTo(me, 'c', 690, () => true)).toBe(true);
    expect(mockGet).not.toHaveBeenCalled();
  });

  it('loads back to an old one in big pages', async () => {
    expect(await loadBackTo(me, 'c', 120, () => true)).toBe(true);
    expect(mockGet).toHaveBeenCalledTimes(3);
  });

  it('says when it’s gone, and stops when the chat is closed', async () => {
    expect(await loadBackTo(me, 'c', 100, () => true)).toBe(false);
    await clearMessaging();
    await syncMessaging(me, 'c');
    mockGet.mockClear();
    expect(await loadBackTo(me, 'c', 1, () => false)).toBe(false);
    expect(mockGet).not.toHaveBeenCalled();
  });
});
