import { render, screen } from '@testing-library/react-native';

import { PostCard, PostDetail } from '@/components/post-card';
import type { FeedPost } from '@/lib/posts';

jest.mock('@/components/post-media', () => ({ MediaGrid: () => null }));
jest.mock('react-native-reanimated', () => ({
  __esModule: true,
  default: { View: jest.requireActual('react-native').View },
  useSharedValue: (v: number) => ({ value: v }),
  useAnimatedStyle: () => ({}),
  withTiming: (v: number) => v,
}));

const post = (importedFrom: FeedPost['importedFrom']): FeedPost => ({
  postId: 'p1',
  authorId: 'maira',
  authorName: 'Maira',
  authorHandle: 'maira',
  createdAtMs: Date.parse('2014-10-14T10:00:00Z'),
  text: 'hello',
  media: [],
  mine: false,
  replyCount: 0,
  likeCount: 0,
  likedByMe: false,
  importedFrom,
});

// An imported post shows the network's logo beside its date, not its name (owner 2026-12-05); screen readers say it.
describe('where an imported post came from', () => {
  it.each([
    ['instagram', 'From Instagram'],
    ['facebook', 'From Facebook'],
    ['snapchat', 'From Snapchat'],
  ] as const)('%s: a logo in the timeline and in the thread', async (from, label) => {
    await render(<PostCard post={post(from)} name="Maira" handle="maira" />);
    expect(screen.getByLabelText(label)).toBeTruthy();
    expect(screen.queryByText(/from (Instagram|Facebook|Snapchat)/)).toBeNull();
    await render(<PostDetail post={post(from)} name="Maira" handle="maira" />);
    expect(screen.getByLabelText(label)).toBeTruthy();
    expect(screen.queryByText(/from (Instagram|Facebook|Snapchat)/)).toBeNull();
  });

  it('nothing on a post made in Circlo', async () => {
    await render(<PostCard post={post(null)} name="Maira" handle="maira" />);
    expect(screen.queryByLabelText(/^From /)).toBeNull();
  });
});
