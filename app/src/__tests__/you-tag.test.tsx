import { fireEvent, render, screen } from '@testing-library/react-native';

import { audienceIcon, PostCard, PostDetail, YouTag } from '@/components/post-card';
import type { FeedPost } from '@/lib/posts';

jest.mock('@/components/post-media', () => ({ MediaGrid: () => null }));
jest.mock('react-native-reanimated', () => ({
  __esModule: true,
  default: { View: jest.requireActual('react-native').View },
  useSharedValue: (v: number) => ({ value: v }),
  useAnimatedStyle: () => ({}),
  withTiming: (v: number) => v,
}));

const post = (mine: boolean): FeedPost => ({
  postId: 'p1',
  authorId: mine ? 'me' : 'maira',
  authorName: mine ? 'Zaheer' : 'Maira',
  authorHandle: mine ? 'zaheer' : 'maira',
  createdAtMs: Date.now(),
  text: 'hello',
  media: [],
  mine,
  replyCount: 0,
  likeCount: 0,
  likedByMe: false,
});

describe('my own posts and replies say "(you)"', () => {
  it('marks my post in the timeline in place of my own handle', async () => {
    await render(<PostCard post={post(true)} name="Zaheer" handle="zaheer" />);
    expect(screen.getByText('(you)')).toBeTruthy();
    expect(screen.queryByText('@zaheer')).toBeNull();
  });

  it('marks my post in the thread, with my handle on its own line below', async () => {
    await render(<PostDetail post={post(true)} name="Zaheer" handle="zaheer" />);
    expect(screen.getByText('(you)')).toBeTruthy();
    expect(screen.getByText('@zaheer')).toBeTruthy();
  });

  it("doesn't mark other people's posts", async () => {
    await render(<PostCard post={post(false)} name="Maira" handle="maira" />);
    expect(screen.queryByText('(you)')).toBeNull();
    expect(screen.getByText('@maira')).toBeTruthy();
    await render(<PostDetail post={post(false)} name="Maira" handle="maira" />);
    expect(screen.queryByText('(you)')).toBeNull();
  });

  it('can leave it out where every post is mine (my own profile)', async () => {
    await render(<PostCard post={post(true)} name="Zaheer" handle="zaheer" hideYou />);
    expect(screen.queryByText('(you)')).toBeNull();
    // Nor my own handle, which tells me nothing and cut my name and the audience short (impeccable audit 2026-12-11).
    expect(screen.queryByText('@zaheer')).toBeNull();
  });

  it('the tag on its own, for reply rows', async () => {
    await render(<YouTag />);
    expect(screen.getByText('(you)')).toBeTruthy();
  });
});

describe('who my post is for', () => {
  it('has a lock only for Only me: a globe for Everyone, a circle for my circles', () => {
    expect(audienceIcon('onlyMe')).toBe('lock-closed');
    expect(audienceIcon('everyone')).toBe('globe-outline');
    expect(audienceIcon('circles')).toBe('ellipse-outline');
  });

  it('sits on the name line, after the time, not on a line of its own', async () => {
    await render(<PostCard post={post(true)} name="Zaheer" handle="zaheer" audience="Closest friends+" />);
    const label = screen.getByText('Closest friends+');
    const nameLine = screen.getByText(/^· /).parent; // the row with the name and the time
    const inside = (node: typeof label | null): boolean => !!node && (node === nameLine || inside(node.parent));
    expect(inside(label)).toBe(true);
  });
});

// Owner 2026-12-12: "it seems the comment icon is gone... bring it back like before that if clicking that also takes the
// user the detailed view of the post" (the impeccable audit of 2026-12-11 had shown it only once someone replied).
describe('a post’s replies', () => {
  it('has a reply icon on every post, with the count once someone replies, opening the post', async () => {
    const onReply = jest.fn();
    await render(<PostCard post={post(false)} name="Maira" handle="maira" onReply={onReply} onOpen={() => {}} />);
    await fireEvent.press(screen.getByRole('button', { name: 'Reply' }));
    expect(onReply).toHaveBeenCalledTimes(1);
    expect(screen.queryByText('0')).toBeNull();
    await render(<PostCard post={{ ...post(false), replyCount: 2 }} name="Maira" handle="maira" onReply={onReply} onOpen={() => {}} />);
    expect(screen.getByRole('button', { name: 'Reply, 2 replies' })).toBeTruthy();
    expect(screen.getByText('2')).toBeTruthy();
  });

  it('in the thread, says how many with no icon (the reply box is under them)', async () => {
    await render(<PostDetail post={{ ...post(false), replyCount: 1 }} name="Maira" handle="maira" />);
    expect(screen.getByText(/reply$/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^Reply/ })).toBeNull();
  });
});
