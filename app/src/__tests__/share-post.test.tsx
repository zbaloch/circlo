import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { Share } from 'react-native';

import { ApiError } from '@/api/client';
import { PostCard } from '@/components/post-card';
import { SharePostSheet, ShareMenu } from '@/components/share-post';
import { SharedPostCard } from '@/components/shared-post-card';
import type { AddressBook } from '@/lib/addressbook';
import type { StoredAccount } from '@/lib/keystore';
import type { Conversation } from '@/lib/messaging';
import type { FeedPost } from '@/lib/posts';
import { clearSharedPosts } from '@/lib/shared-posts';

jest.mock('@/components/keyboard-spacer', () => ({ KeyboardSpacer: () => null }));
jest.mock('@/components/post-media', () => ({ MediaGrid: () => null }));
jest.mock('react-native-reanimated', () => ({
  __esModule: true,
  default: { View: jest.requireActual('react-native').View },
  useSharedValue: (v: number) => ({ value: v }),
  useAnimatedStyle: () => ({}),
  withTiming: (v: number) => v,
}));
const mockPush = jest.fn();
jest.mock('expo-router', () => ({ router: { push: (p: unknown) => mockPush(p) } }));
jest.mock('@/api/client', () => {
  const actual = jest.requireActual('@/api/client');
  return { ...actual, api: {} };
});
const mockToast = jest.fn();
jest.mock('@/lib/toast', () => ({ showToast: (m: string) => mockToast(m) }));
const mockCopy = jest.fn(async (_t: string) => true);
jest.mock('expo-clipboard', () => ({ setStringAsync: (t: string) => mockCopy(t) }));
jest.mock('@/lib/blocks', () => ({ useBlocked: () => new Set(), visibleConversations: (c: unknown[]) => c }));
const person = (name: string, circles: number[]) => ({ status: 'accepted' as const, displayName: name, handle: name.toLowerCase(), bio: '', avatarUrl: null, circles });
const mockBook: AddressBook = { contacts: { ana: person('Ana', [1]), sam: person('Sam', [2]) }, circleDefs: [] };
jest.mock('@/lib/addressbook', () => ({ ...jest.requireActual('@/lib/addressbook'), loadAddressBook: async () => mockBook }));
let mockChats: Conversation[] = [];
const mockStart = jest.fn(async (_a: unknown, ids: string[]) => `new-${ids[0]}`);
const mockSend = jest.fn(async (..._a: unknown[]) => {});
jest.mock('@/lib/messaging', () => ({
  ...jest.requireActual('@/lib/messaging'),
  useConversations: () => mockChats,
  syncMessaging: async () => {},
  startChat: (a: unknown, ids: string[]) => mockStart(a, ids),
  sendMessage: (...a: unknown[]) => mockSend(...a),
}));
const mockFetch = jest.fn();
jest.mock('@/lib/posts', () => ({ ...jest.requireActual('@/lib/posts'), fetchPost: (...a: unknown[]) => mockFetch(...a) }));

const account = { userId: 'me', handle: 'me' } as StoredAccount;
const post = (over: Partial<FeedPost> = {}): FeedPost => ({
  postId: 'p1',
  authorId: 'zoe',
  authorName: 'Zoe',
  authorHandle: 'zoe',
  createdAtMs: Date.now(),
  text: 'Picnic on Sunday',
  media: [],
  mine: false,
  replyCount: 0,
  likeCount: 0,
  likedByMe: false,
  ...over,
});
const samChat = {
  groupId: 'c-sam', name: null, members: ['sam'], people: { sam: { name: 'Sam', handle: 'sam', avatarUrl: null } },
  readSeq: 0, unread: 0, messages: [], loaded: true, hasOlder: false, active: true, updatedAtMs: 1,
} as unknown as Conversation;

beforeEach(() => {
  jest.clearAllMocks();
  mockChats = [samChat];
  clearSharedPosts();
});

describe('a post’s share icon (X style)', () => {
  it('is at the end of every post’s actions, even with no replies', async () => {
    const onShare = jest.fn();
    await render(<PostCard post={post()} name="Zoe" onShare={onShare} />);
    await fireEvent.press(screen.getByRole('button', { name: 'Share post' }));
    expect(onShare).toHaveBeenCalled();
  });

  it('offers Send via Chat and Copy link', async () => {
    const onChat = jest.fn();
    const onCopy = jest.fn();
    await render(<ShareMenu open onChat={onChat} onCopy={onCopy} onClose={() => {}} />);
    await fireEvent.press(screen.getByText('Send via Chat'));
    expect(onChat).toHaveBeenCalled();
    await fireEvent.press(screen.getByText('Copy link'));
    expect(onCopy).toHaveBeenCalled();
  });
});

describe('Send via Chat', () => {
  const row = (name: string) => screen.getByRole('checkbox', { name: new RegExp(`^${name}`) });

  it('lists my chats, then my other connections, and searches them', async () => {
    await render(<SharePostSheet account={account} post={post()} onClose={() => {}} />);
    await screen.findByText('Ana');
    expect(screen.getAllByRole('checkbox').map((r) => r.props.accessibilityLabel)).toEqual(['Sam', 'Ana']);
    await fireEvent.changeText(screen.getByLabelText('Search people and chats'), 'an');
    expect(screen.getAllByRole('checkbox').map((r) => r.props.accessibilityLabel)).toEqual(['Ana']);
  });

  it('sends the post’s link and my comment, starting a chat with someone I have none with', async () => {
    const onClose = jest.fn();
    await render(<SharePostSheet account={account} post={post()} onClose={onClose} />);
    await screen.findByText('Ana');
    expect(screen.queryByRole('button', { name: 'Send' })).toBeNull();
    await fireEvent.press(row('Sam'));
    await fireEvent.press(row('Ana'));
    await fireEvent.changeText(screen.getByLabelText('Add a comment'), 'Coming?');
    await fireEvent.press(screen.getByRole('button', { name: 'Send to 2' }));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(mockStart).toHaveBeenCalledWith(account, ['ana']);
    const sent = mockSend.mock.calls.map(([, chat, text]) => [chat, text]);
    expect(sent).toEqual(
      expect.arrayContaining([
        ['c-sam', 'https://app.hellocirclo.com/post/p1'],
        ['c-sam', 'Coming?'],
        ['new-ana', 'https://app.hellocirclo.com/post/p1'],
        ['new-ana', 'Coming?'],
      ]),
    );
    expect(mockToast).toHaveBeenCalledWith('Sent to 2 chats');
  });

  it('on my own post, people who can’t see it are greyed out and can’t be picked', async () => {
    await render(<SharePostSheet account={account} post={post({ mine: true, authorId: 'me', audience: { kind: 'circles', ids: [1] } })} onClose={() => {}} />);
    await screen.findByText('Ana');
    expect(row('Sam').props.accessibilityState).toMatchObject({ disabled: true });
    expect(screen.getByText('Can’t see this post')).toBeTruthy();
    expect(row('Ana').props.accessibilityState).toMatchObject({ disabled: false });
  });

  it('on someone else’s post, nobody is marked', async () => {
    await render(<SharePostSheet account={account} post={post()} onClose={() => {}} />);
    await screen.findByText('Ana');
    expect(screen.queryByText('Can’t see this post')).toBeNull();
  });
});

// Owner's screenshot 2026-12-12 (X on an iPhone): the share icon opens the list straight away, with Copy Link and
// Share via… along the bottom until someone is picked.
describe('Share on phones', () => {
  it('has Copy Link and Share via… along the bottom', async () => {
    const share = jest.spyOn(Share, 'share').mockResolvedValue({ action: 'sharedAction', activityType: undefined });
    const onClose = jest.fn();
    await render(<SharePostSheet account={account} post={post()} onClose={onClose} />);
    await screen.findByText('Ana');
    await fireEvent.press(screen.getByRole('button', { name: 'Copy Link' }));
    await waitFor(() => expect(mockCopy).toHaveBeenCalledWith('https://app.hellocirclo.com/post/p1'));
    expect(mockToast).toHaveBeenCalledWith('Link copied');
    await fireEvent.press(screen.getByRole('button', { name: 'Share via…' }));
    expect(share).toHaveBeenCalledWith({ url: 'https://app.hellocirclo.com/post/p1' });
    expect(onClose).toHaveBeenCalled();
  });

  it('once someone is picked, the comment box and Send take their place', async () => {
    await render(<SharePostSheet account={account} post={post()} onClose={() => {}} />);
    await screen.findByText('Ana');
    await fireEvent.press(screen.getByRole('checkbox', { name: 'Ana' }));
    expect(screen.queryByRole('button', { name: 'Copy Link' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Send' })).toBeTruthy();
  });

  it('a group shows its people’s usernames', async () => {
    mockChats = [{ ...samChat, groupId: 'c-g', name: 'Picnic', members: ['sam', 'ana'], people: { sam: { name: 'Sam', handle: 'sam', avatarUrl: null }, ana: { name: 'Ana', handle: 'ana', avatarUrl: null } } } as Conversation];
    await render(<SharePostSheet account={account} post={post()} onClose={() => {}} />);
    expect(await screen.findByText('@sam, @ana')).toBeTruthy();
  });
});

describe('a post shared in a chat', () => {
  it('shows the post as I may see it, and opens it', async () => {
    mockFetch.mockResolvedValueOnce(post());
    await render(<SharedPostCard account={account} postId="p1" mine={false} />);
    await fireEvent.press(await screen.findByRole('link', { name: /Post by Zoe/ }));
    expect(mockPush).toHaveBeenCalledWith({ pathname: '/post/[id]', params: { id: 'p1' } });
  });

  it('says it isn’t available when I can’t see it, and shows nothing of it', async () => {
    mockFetch.mockRejectedValueOnce(new ApiError(404, 'not_found'));
    await render(<SharedPostCard account={account} postId="p2" mine={false} />);
    expect(await screen.findByText('This post isn’t available')).toBeTruthy();
    expect(screen.queryByText('Picnic on Sunday')).toBeNull();
  });
});
