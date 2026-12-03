// Owner 2026-12-03: an invite link that opened the app said "Couldn't use this invite. Something went wrong", and worked
// on the second tap. The invite screen asked the server before the session had set its token renewal up (React runs a
// screen's effects before the session's), so the server's "not signed in" came back with nothing to renew the token
// and the call wasn't retried. A session call is now retried with whatever renewal the session has by the time the
// answer comes.
type Client = typeof import('@/api/client');

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});

function freshClient(): Client {
  let client!: Client;
  jest.isolateModules(() => {
    client = jest.requireActual<Client>('@/api/client');
  });
  return client;
}

describe('a call made while the app is still starting', () => {
  it('is retried once the session can renew the token, instead of failing', async () => {
    let answer!: () => void;
    const firstAnswered = new Promise<void>((resolve) => (answer = resolve));
    let sent!: () => void;
    const firstSent = new Promise<void>((resolve) => (sent = resolve));
    const fetch = jest.fn(async (input: Request | string, init?: RequestInit) => {
      const req = input instanceof Request ? input : new Request(input, init);
      if (req.headers.get('Authorization') === 'Bearer fresh') return json(200, { userId: 'u1', name: 'Ana', username: 'ana' });
      sent();
      await firstAnswered; // the session sets its renewal up while this first call is on its way
      return json(401, { error: 'unauthorized' });
    });
    globalThis.fetch = fetch as unknown as typeof globalThis.fetch;
    const client = freshClient(); // the client takes fetch when it loads

    const call = client.api.POST('/v1/invites/preview', { body: { token: 'abc' } });
    await firstSent;
    client.setRefresher(async () => {
      client.setAccessToken('fresh');
      return 'fresh';
    });
    answer();
    const res = await call;

    expect(res.response.status).toBe(200);
    expect(res.data).toMatchObject({ name: 'Ana' });
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it('still never retries signing in itself', async () => {
    const fetch = jest.fn(async () => json(401, { error: 'unauthorized' }));
    globalThis.fetch = fetch as unknown as typeof globalThis.fetch;
    const client = freshClient();
    client.setRefresher(async () => 'fresh');
    const res = await client.api.POST('/v1/auth/login', { body: { login: 'ana', password: 'wrong password' } });
    expect(res.response.status).toBe(401);
    expect(fetch).toHaveBeenCalledTimes(1);
  });
});
