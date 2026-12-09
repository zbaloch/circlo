import { router } from 'expo-router';

import { enqueuePost } from '@/lib/outbox';
import { showToast, type ToastAction } from '@/lib/toast';

jest.mock('expo-router', () => ({ router: { push: jest.fn() } }));
jest.mock('@/lib/toast', () => ({ showToast: jest.fn() }));
jest.mock('@/lib/feed-store', () => ({ putPost: jest.fn() }));
const mockPublish = jest.fn();
jest.mock('@/lib/posts', () => ({ publishPost: (...a: unknown[]) => mockPublish(...a) }));

const account = { userId: 'me', handle: 'me' } as never;
const draft = { text: 'Dinner', media: [], audience: { kind: 'everyone' } } as never;
const settle = () => new Promise((r) => setTimeout(r, 0));

// Owner 2026-12-09: a small confirmation that a post was really added.
describe('posting in the background', () => {
  beforeEach(() => jest.mocked(showToast).mockClear());

  it('says "Posted" once it is up, with View opening the post', async () => {
    mockPublish.mockResolvedValue({ postId: 'p1' });
    enqueuePost(account, draft);
    await settle();
    expect(showToast).toHaveBeenCalledWith('Posted', expect.objectContaining({ text: 'View' }));
    (jest.mocked(showToast).mock.calls[0][1] as ToastAction).onPress();
    expect(router.push).toHaveBeenCalledWith('/post/p1');
  });

  it('says nothing when it fails (the card on Home offers Retry)', async () => {
    mockPublish.mockRejectedValue(new Error('Upload failed'));
    enqueuePost(account, draft);
    await settle();
    expect(showToast).not.toHaveBeenCalled();
  });
});
