import type { AddressBook, Contact } from '@/lib/addressbook';
import type { Conversation } from '@/lib/messaging';
import { appPath, canSeeMine, postLink, sendPost, sentToast, sharedPostId, shareTargets, targetSubtitle, type ShareTarget } from '@/lib/share-post';

jest.mock('@/api/client', () => ({}));

const contact = (displayName: string, handle: string, circles: number[], status: Contact['status'] = 'accepted'): Contact =>
  ({ status, displayName, handle, bio: '', avatarUrl: null, circles }) as Contact;

const book: Pick<AddressBook, 'contacts'> = {
  contacts: {
    ana: contact('Ana', 'ana', [1]),
    sam: contact('Sam', 'sam', [2]),
    zoe: contact('Zoe', 'zoe', []),
    pat: contact('Pat', 'pat', [1], 'outgoing' as Contact['status']),
  },
};

const chat = (groupId: string, members: string[], extra: Partial<Conversation> = {}): Conversation =>
  ({
    groupId,
    name: null,
    members,
    people: Object.fromEntries(members.map((u) => [u, { name: book.contacts[u]?.displayName ?? u, handle: u, avatarUrl: null }])),
    readSeq: 0,
    unread: 0,
    messages: [],
    loaded: true,
    hasOlder: false,
    active: true,
    updatedAtMs: 0,
    ...extra,
  }) as Conversation;

const titleOf = (c: Conversation) => c.name || c.members.map((u) => c.people[u].name).join(' and ');
const theirs = { mine: false };

describe('post links', () => {
  it('point at the post on the web app, which opens the app when it’s installed', () => {
    expect(postLink('p1')).toBe('https://app.hellocirclo.com/post/p1');
  });

  it('are known as app screens, and other links are not', () => {
    expect(appPath('https://app.hellocirclo.com/post/p1')).toBe('/post/p1');
    expect(appPath('https://app.hellocirclo.com')).toBe('/');
    expect(appPath('https://www.hellocirclo.com/terms')).toBeNull();
    expect(appPath('https://app.hellocirclo.com.evil.example/post/p1')).toBeNull();
    expect(appPath('http://app.hellocirclo.com/post/p1')).toBeNull();
  });

  it('a message that is only a post link is that post; a link inside other words is not', () => {
    expect(sharedPostId('https://app.hellocirclo.com/post/abc-123')).toBe('abc-123');
    expect(sharedPostId('  https://app.hellocirclo.com/post/abc/ ')).toBe('abc');
    expect(sharedPostId('look https://app.hellocirclo.com/post/abc')).toBeNull();
    expect(sharedPostId('https://app.hellocirclo.com/friend/abc')).toBeNull();
    expect(sharedPostId('https://app.hellocirclo.com/post/../settings')).toBeNull();
  });
});

describe('who can see my own post (author only)', () => {
  it('Everyone is my current friends, circles the friends in them, Only me nobody', () => {
    expect(canSeeMine(book, { kind: 'everyone' }, 'zoe')).toBe(true);
    expect(canSeeMine(book, { kind: 'everyone' }, 'pat')).toBe(false); // a request, not a friend
    expect(canSeeMine(book, { kind: 'circles', ids: [1] }, 'ana')).toBe(true);
    expect(canSeeMine(book, { kind: 'circles', ids: [1] }, 'sam')).toBe(false);
    expect(canSeeMine(book, { kind: 'onlyMe' }, 'ana')).toBe(false);
    expect(canSeeMine(book, { kind: 'everyone' }, 'stranger')).toBe(false);
  });
});

describe('the Share sheet’s rows', () => {
  const chats = [chat('c-sam', ['sam']), chat('c-group', ['ana', 'zoe'], { name: 'Picnic' }), chat('c-closed', ['ana'], { closed: true }), chat('c-left', ['zoe'], { active: false })];
  const rows = (over: Partial<Parameters<typeof shareTargets>[0]> = {}) =>
    shareTargets({ chats, book, myId: 'me', blocked: new Set(), post: theirs, titleOf, ...over });

  it('lists my open chats first, then connections I have no chat with, by name', () => {
    expect(rows().map((r) => r.key)).toEqual(['chat:c-sam', 'chat:c-group', 'person:ana', 'person:zoe']);
  });

  it('a 1:1 chat is the person: their name, handle and photo', () => {
    expect(rows()[0]).toMatchObject({ chatId: 'c-sam', userId: 'sam', title: 'Sam', handle: 'sam', avatarId: 'sam' });
    expect(rows()[1]).toMatchObject({ chatId: 'c-group', userId: undefined, title: 'Picnic', avatarId: 'c-group' });
  });

  it('under a name: the @username, a group’s usernames, or that they can’t see it', () => {
    expect(targetSubtitle(rows()[0])).toBe('@sam');
    expect(rows()[1].others?.map((o) => o.id)).toEqual(['ana', 'zoe']);
    expect(targetSubtitle(rows()[1])).toBe('@ana, @zoe');
    expect(targetSubtitle({ ...rows()[0], cantSee: true })).toBe('Can’t see this post');
  });

  it('leaves out blocked people and requests that aren’t accepted', () => {
    const keys = rows({ blocked: new Set(['zoe']) }).map((r) => r.key);
    expect(keys).not.toContain('person:zoe');
    expect(keys).not.toContain('person:pat');
  });

  it('searches names and usernames, and anyone in a group', () => {
    expect(rows({ query: '@SA' }).map((r) => r.key)).toEqual(['chat:c-sam']);
    expect(rows({ query: 'zoe' }).map((r) => r.key)).toEqual(['chat:c-group', 'person:zoe']);
  });

  it('marks nobody on someone else’s post: that would tell me who it was shared with', () => {
    expect(rows().every((r) => !r.cantSee)).toBe(true);
    // Even if the app somehow had an audience for it.
    expect(rows({ post: { mine: false, audience: { kind: 'circles', ids: [1] } } }).every((r) => !r.cantSee)).toBe(true);
  });

  it('on my own post, marks chats and people who can’t see it', () => {
    const mine = rows({ post: { mine: true, audience: { kind: 'circles', ids: [1] } } });
    const cant = Object.fromEntries(mine.map((r) => [r.key, r.cantSee]));
    expect(cant).toEqual({ 'chat:c-sam': true, 'chat:c-group': true, 'person:ana': false, 'person:zoe': true });
  });
});

describe('sending', () => {
  const target = (t: Partial<ShareTarget>): ShareTarget => ({ key: 'k', title: 'T', avatarId: 'a', cantSee: false, ...t });

  it('sends the link, then my note, to each chat, starting a 1:1 chat where there’s none', async () => {
    const sentTo: [string, string][] = [];
    const io = {
      startChat: jest.fn(async (ids: string[]) => `new-${ids[0]}`),
      send: jest.fn(async (chatId: string, text: string) => void sentTo.push([chatId, text])),
    };
    const out = await sendPost([target({ chatId: 'c1', title: 'Sam' }), target({ userId: 'ana', title: 'Ana' })], 'p1', '  look!  ', io);
    expect(out.sent.map((t) => t.title)).toEqual(['Sam', 'Ana']);
    expect(out.failed).toBe(0);
    expect(io.startChat).toHaveBeenCalledWith(['ana']);
    // Chats are sent to at the same time; in each one, the link comes first.
    const inChat = (id: string) => sentTo.filter(([c]) => c === id).map(([, t]) => t);
    expect(inChat('c1')).toEqual(['https://app.hellocirclo.com/post/p1', 'look!']);
    expect(inChat('new-ana')).toEqual(['https://app.hellocirclo.com/post/p1', 'look!']);
  });

  it('sends no empty note, and counts what failed', async () => {
    const io = { startChat: jest.fn(), send: jest.fn(async (chatId: string) => { if (chatId === 'bad') throw new Error('x'); }) };
    const out = await sendPost([target({ chatId: 'ok', title: 'A' }), target({ chatId: 'bad', title: 'B' })], 'p1', ' ', io);
    expect(out.sent.map((t) => t.title)).toEqual(['A']);
    expect(out.failed).toBe(1);
    expect(io.send).toHaveBeenCalledTimes(2);
  });

  it('says where it went', () => {
    expect(sentToast(['Ana'], 0)).toBe('Sent to Ana');
    expect(sentToast(['Ana', 'Sam'], 0)).toBe('Sent to 2 chats');
    expect(sentToast(['Ana'], 1)).toBe('Sent to 1. Couldn’t send to 1; try again.');
    expect(sentToast([], 2)).toBe('Couldn’t send it. Try again.');
  });
});
