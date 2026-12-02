import { coveredBy } from '@/lib/push-route';

// Owner 2026-12-02: "the notifications that were sent still show… at least on that specific device should go away".
// Which notifications on the phone a screen has caught me up on.
describe('notifications I have caught up on', () => {
  const message = (chatId: string) => ({ data: { type: 'message', chatId }, identifier: 'x' });
  const reply = (postId: string) => ({ data: { type: 'reply', postId, replyId: 'r' }, identifier: 'x' });
  const C1 = '11111111-1111-1111-1111-111111111111';
  const C2 = '22222222-2222-2222-2222-222222222222';

  it('a chat covers its own messages only', () => {
    expect(coveredBy({ kind: 'chat', chatId: C1 }, message(C1))).toBe(true);
    expect(coveredBy({ kind: 'chat', chatId: C1 }, message(C2))).toBe(false);
    expect(coveredBy({ kind: 'chat', chatId: C1 }, reply(C1))).toBe(false);
  });

  it('nothing unread in any chat covers every message', () => {
    expect(coveredBy({ kind: 'allMessages' }, message(C2))).toBe(true);
    expect(coveredBy({ kind: 'allMessages' }, reply(C1))).toBe(false);
  });

  it('a post covers the replies to it', () => {
    expect(coveredBy({ kind: 'post', postId: C1 }, reply(C1))).toBe(true);
    expect(coveredBy({ kind: 'post', postId: C1 }, reply(C2))).toBe(false);
  });

  it('the Notifications tab covers replies, requests, new friends and the daily note, not messages or security alerts', () => {
    for (const type of ['reply', 'request', 'friend', 'digest', 'test', 'activity']) {
      expect(coveredBy({ kind: 'notifications' }, { data: { type }, identifier: 'x' })).toBe(true);
    }
    expect(coveredBy({ kind: 'notifications' }, message(C1))).toBe(false);
    expect(coveredBy({ kind: 'notifications' }, { data: { type: 'security' }, identifier: 'x' })).toBe(false);
    expect(coveredBy({ kind: 'notifications' }, { data: { type: 'people', contactId: C1 }, identifier: 'x' })).toBe(false);
  });

  it('a notification Android drew itself (no data in reach) is known by its tag, the push type', () => {
    expect(coveredBy({ kind: 'notifications' }, { data: {}, identifier: 'reply' })).toBe(true);
    expect(coveredBy({ kind: 'allMessages' }, { data: {}, identifier: 'message' })).toBe(true);
    // Which chat it was is unknown: one chat doesn't cover it.
    expect(coveredBy({ kind: 'chat', chatId: C1 }, { data: {}, identifier: 'message' })).toBe(false);
  });
});
