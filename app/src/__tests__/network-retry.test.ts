// Owner 2026-12-10: replies "almost always" failed to load when a notification opened the post. iOS drops an app's
// connections while it sleeps, so the first request after it wakes often fails before reaching the server ("The
// network connection was lost"). The client tries a failed read once more; it never repeats anything that changes
// something (a reply or a post sent twice), nor a session refresh (a refresh token used twice ends the session).
type Client = typeof import('@/api/client');

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const realFetch = globalThis.fetch;

function client(): Client {
  let c!: Client;
  jest.isolateModules(() => {
    c = jest.requireActual<Client>('@/api/client');
  });
  c.setAccessToken('a1');
  return c;
}

afterEach(() => {
  globalThis.fetch = realFetch;
});

describe('a request that never reached the server', () => {
  it('is tried once more when it only reads', async () => {
    const fetch = jest.fn().mockRejectedValueOnce(new TypeError('Network request failed')).mockResolvedValueOnce(json(200, []));
    globalThis.fetch = fetch;
    const { api, ok } = client();
    const rows = ok(await api.GET('/v1/posts/{postId}/replies', { params: { path: { postId: 'p1' } } }));
    expect(rows).toEqual([]);
    expect(fetch).toHaveBeenCalledTimes(2);
    expect((fetch.mock.calls[1][0] as Request).headers.get('Authorization')).toBe('Bearer a1');
  });

  it('fails if the second try fails too', async () => {
    const fetch = jest.fn().mockRejectedValue(new TypeError('Network request failed'));
    globalThis.fetch = fetch;
    const { api } = client();
    await expect(api.GET('/v1/posts/{postId}/replies', { params: { path: { postId: 'p1' } } })).rejects.toThrow('Network request failed');
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it('is never repeated when it changes something, or refreshes the session', async () => {
    const fetch = jest.fn().mockRejectedValue(new TypeError('Network request failed'));
    globalThis.fetch = fetch;
    const { api } = client();
    await expect(api.POST('/v1/posts/{postId}/replies', { params: { path: { postId: 'p1' } }, body: { text: 'hi' } })).rejects.toThrow();
    await expect(api.POST('/v1/auth/refresh', { body: { refreshToken: 'r0' } })).rejects.toThrow();
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it('is not repeated when the server answered, even with an error', async () => {
    const fetch = jest.fn().mockResolvedValue(json(500, { error: 'internal' }));
    globalThis.fetch = fetch;
    const { api } = client();
    await api.GET('/v1/posts/{postId}/replies', { params: { path: { postId: 'p1' } } });
    expect(fetch).toHaveBeenCalledTimes(1);
  });
});
