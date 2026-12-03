// Two tabs of the web app share one stored refresh token, and the server rotates it on every use. Refreshes are taken
// under a Web Lock across tabs, and the token is read inside the lock, so a tab that waited uses the token the other
// tab just stored instead of the one it had already spent. Phones have one copy of the app and never take the lock.
import { Platform } from 'react-native';

type Client = typeof import('@/api/client');

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

/** A server that rotates the refresh token on every use and accepts any access token it has issued. */
function fakeServer() {
  let current = 'r0';
  let issued = 0;
  const valid = new Set<string>();
  const spent: string[] = [];
  const fetch = jest.fn(async (input: Request | string, init?: RequestInit) => {
    const req = input instanceof Request ? input : new Request(input, init);
    if (new URL(req.url).pathname === '/v1/auth/refresh') {
      const { refreshToken } = (await req.json()) as { refreshToken: string };
      spent.push(refreshToken);
      if (refreshToken !== current) return json(401, { error: 'unauthorized' });
      issued++;
      current = `r${issued}`;
      valid.add(`a${issued}`);
      return json(200, { accessToken: `a${issued}`, refreshToken: current });
    }
    const auth = req.headers.get('Authorization')?.replace('Bearer ', '');
    return auth && valid.has(auth) ? json(200, []) : json(401, { error: 'unauthorized' });
  });
  return { fetch, spent };
}

/** A tab: its own copy of the client, refreshing from storage shared with the other tabs (localStorage). */
function openTab(storage: Map<string, string>): Client {
  let client!: Client;
  jest.isolateModules(() => {
    client = jest.requireActual<Client>('@/api/client');
  });
  client.setRefresher(async () => {
    const stored = storage.get('refresh')!;
    const tokens = client.ok(await client.api.POST('/v1/auth/refresh', { body: { refreshToken: stored } }));
    client.setAccessToken(tokens.accessToken);
    storage.set('refresh', tokens.refreshToken);
    return tokens.accessToken;
  });
  return client;
}

/** navigator.locks: one holder of a name at a time, the others queued in order. */
function webLocks() {
  let tail: Promise<unknown> = Promise.resolve();
  return {
    request: jest.fn((_name: string, cb: () => Promise<unknown>) => {
      const run = tail.then(cb);
      tail = run.catch(() => undefined);
      return run;
    }),
  };
}

const realFetch = globalThis.fetch;
const nav = globalThis.navigator;

afterEach(() => {
  globalThis.fetch = realFetch;
  Object.defineProperty(globalThis, 'navigator', { value: nav, configurable: true, writable: true });
});

function setNavigator(value: unknown) {
  Object.defineProperty(globalThis, 'navigator', { value, configurable: true, writable: true });
}

describe('refreshing the session in the web app', () => {
  it('two tabs refreshing at once each rotate the token the other one stored, never the same token twice', async () => {
    jest.replaceProperty(Platform, 'OS', 'web');
    const locks = webLocks();
    setNavigator({ ...nav, locks });
    const server = fakeServer();
    globalThis.fetch = server.fetch as never;
    const storage = new Map([['refresh', 'r0']]);
    const [a, b] = [openTab(storage), openTab(storage)];

    const [ra, rb] = await Promise.all([a.api.GET('/v1/me/people-you-may-know'), b.api.GET('/v1/me/people-you-may-know')]);

    expect(ra.response.status).toBe(200);
    expect(rb.response.status).toBe(200);
    expect(server.spent).toEqual(['r0', 'r1']);
    expect(storage.get('refresh')).toBe('r2');
    expect(locks.request).toHaveBeenCalledWith('circlo-refresh', expect.any(Function));
  });

  it('still refreshes in a browser without Web Locks', async () => {
    jest.replaceProperty(Platform, 'OS', 'web');
    setNavigator({ ...nav, locks: undefined });
    const server = fakeServer();
    globalThis.fetch = server.fetch as never;
    const tab = openTab(new Map([['refresh', 'r0']]));
    expect((await tab.api.GET('/v1/me/people-you-may-know')).response.status).toBe(200);
    expect(server.spent).toEqual(['r0']);
  });
});

describe('withRefreshLock', () => {
  it('takes the lock on the web', async () => {
    jest.replaceProperty(Platform, 'OS', 'web');
    const locks = webLocks();
    setNavigator({ ...nav, locks });
    const { withRefreshLock } = jest.requireActual<Client>('@/api/client');
    await expect(withRefreshLock(async () => 'done')).resolves.toBe('done');
    expect(locks.request).toHaveBeenCalledTimes(1);
  });

  it('runs at once on a phone, as before', async () => {
    jest.replaceProperty(Platform, 'OS', 'ios');
    const locks = webLocks();
    setNavigator({ ...nav, locks });
    const { withRefreshLock } = jest.requireActual<Client>('@/api/client');
    await expect(withRefreshLock(async () => 'done')).resolves.toBe('done');
    expect(locks.request).not.toHaveBeenCalled();
  });
});
