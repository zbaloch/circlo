import { clearMessaging, conversationsSnapshot, NOT_CONNECTED, sendMessage, syncMessaging } from '@/lib/messaging';

// Owner 2026-12-03: unfriending or blocking someone closes our 1:1 chat. It keeps what was said, but nobody can write or
// call in it until we're connected again; the server says so on the chat (`closed`) and refuses a message (403
// `not_connected`).
const mockGet = jest.fn();
const mockPost = jest.fn();
jest.mock('@/api/client', () => {
  class ApiError extends Error {
    readonly code: string;
    constructor(code: string) {
      super(code);
      this.code = code;
    }
  }
  return {
    ApiError,
    api: { GET: (...a: unknown[]) => mockGet(...a), POST: (...a: unknown[]) => mockPost(...a) },
    ok: (r: { data?: unknown; error?: { error: string } }) => {
      if (r.error) throw new ApiError(r.error.error);
      return r.data;
    },
  };
});
jest.mock('@/lib/delivered', () => ({ clearDelivered: jest.fn(async () => {}) }));

const account = { userId: 'me', handle: 'me' } as never;
const chat = (id: string, extra: object = {}) => ({
  chatId: id,
  name: null,
  members: [{ userId: 'bo', name: 'Bo', username: 'bo', avatarUrl: null }],
  lastMessage: null,
  unread: 0,
  readSeq: 0,
  updatedAt: '2026-12-03T10:00:00Z',
  ownerId: 'me',
  ...extra,
});

beforeEach(() => {
  jest.clearAllMocks();
  clearMessaging();
});

describe('a closed chat', () => {
  it('is closed when the server says so, open otherwise (and from a server before it)', async () => {
    mockGet.mockResolvedValue({ data: [chat('shut', { closed: true }), chat('open', { closed: false }), chat('older')] });
    await syncMessaging(account);
    const closed = Object.fromEntries(conversationsSnapshot().map((c) => [c.groupId, c.closed]));
    expect(closed).toEqual({ shut: true, open: false, older: false });
  });

  it('sends nothing, and says why', async () => {
    mockGet.mockResolvedValue({ data: [chat('shut', { closed: true })] });
    await syncMessaging(account);
    await expect(sendMessage(account, 'shut', 'hello?')).rejects.toThrow(NOT_CONNECTED);
    expect(mockPost).not.toHaveBeenCalled();
  });

  it('closes when the server refuses a message because we are no longer connected', async () => {
    mockGet.mockResolvedValue({ data: [chat('was-open', { closed: false })] });
    await syncMessaging(account);
    mockPost.mockResolvedValue({ error: { error: 'not_connected' }, response: { status: 403 } });
    await expect(sendMessage(account, 'was-open', 'hello?')).rejects.toThrow(NOT_CONNECTED);
    expect(conversationsSnapshot()[0].closed).toBe(true);
  });
});
