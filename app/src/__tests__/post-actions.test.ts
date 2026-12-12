import { replyTarget } from '@/components/post-actions';

// Post actions open the Share sheet, whose comment box rises with the keyboard (native only).
jest.mock('@/components/keyboard-spacer', () => ({ KeyboardSpacer: () => null }));

jest.mock('expo-router', () => ({ router: { push: jest.fn() } }));
jest.mock('@/api/client', () => ({}));

describe('a post’s reply icon', () => {
  // Owner 2026-12-05: replies are written in the box under the post (Facebook style), so the icon opens the post.
  it('opens the post ready to type when nobody has replied yet', () => {
    expect(replyTarget({ postId: 'p', replyCount: 0 })).toEqual({ pathname: '/post/[id]', params: { id: 'p', write: '1' } });
  });

  it('opens the post with its replies to read first when there are some', () => {
    expect(replyTarget({ postId: 'p', replyCount: 3 })).toEqual({ pathname: '/post/[id]', params: { id: 'p' } });
  });
});
