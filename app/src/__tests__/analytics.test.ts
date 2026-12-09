import { api } from '@/api/client';
import { APTABASE_APP_KEY, USAGE_EVENTS, usageEvent } from '@/lib/analytics';

// The Jest stub (jest.aptabase-stub.js) in place of the SDK.
const aptabase = jest.requireActual<{ init: jest.Mock; trackEvent: jest.Mock }>('@aptabase/react-native');

// Owner 2026-12-10: usage counts in Aptabase from the apps and the web app (was NeatStats, from the server). Only the
// kind of thing done and the platform: never ids, names or anything anyone wrote.
describe('usage counts', () => {
  // The API's methods per path template, from docs/api/openapi.yaml ("  /v1/posts:" then "    post:" lines).
  const { readFileSync } = jest.requireActual<{ readFileSync: (path: string, encoding: 'utf8') => string }>('fs');
  const routes = new Set<string>();
  let path = '';
  for (const line of readFileSync(`${process.cwd()}/../docs/api/openapi.yaml`, 'utf8').split(/\r?\n/)) {
    const p = /^  (\/v1\/\S+):\s*$/.exec(line);
    if (p) path = p[1];
    const m = /^    (get|put|post|patch|delete):/.exec(line);
    if (m && path) routes.add(`${m[1].toUpperCase()} ${path}`);
    if (/^\S/.test(line)) path = '';
  }

  it('are only for routes the API has, named area/name', () => {
    expect(routes.has('POST /v1/posts')).toBe(true);
    for (const [route, event] of Object.entries(USAGE_EVENTS)) {
      expect(routes).toContain(route);
      expect(event).toMatch(/^[a-z]+\/[a-z-]+$/);
    }
  });

  it('count successful calls only, and a sign-in only once it is done', () => {
    expect(usageEvent('POST', '/v1/posts', 201)).toBe('posts/created');
    expect(usageEvent('POST', '/v1/posts', 400)).toBeNull();
    expect(usageEvent('GET', '/v1/posts', 200)).toBeNull();
    expect(usageEvent('POST', '/v1/auth/login', 202)).toBeNull(); // a code was emailed: not signed in yet
    expect(usageEvent('POST', '/v1/auth/login', 200)).toBe('account/signed-in');
    expect(usageEvent('PUT', '/v1/posts/{postId}/like', 200)).toBe('posts/liked');
  });

  describe('through the API client', () => {
    afterEach(() => aptabase.trackEvent.mockClear());
    // The server's answer, given to openapi-fetch for one call.
    const answer = (status: number) => ({ fetch: async () => new Response('{}', { status, headers: { 'Content-Type': 'application/json' } }) });

    it('sends the event and the platform, nothing from the call', async () => {
      await api.POST('/v1/posts/{postId}/replies', { params: { path: { postId: '11111111-1111-1111-1111-111111111111' } }, body: { text: 'A secret reply' }, ...answer(201) });
      expect(aptabase.init).toHaveBeenCalledWith(APTABASE_APP_KEY, expect.objectContaining({ enableWeb: true }));
      expect(aptabase.trackEvent).toHaveBeenCalledTimes(1);
      expect(aptabase.trackEvent).toHaveBeenCalledWith('posts/replied', { platform: 'ios' });
      expect(JSON.stringify(aptabase.trackEvent.mock.calls)).not.toMatch(/1111|secret/i);
    });

    it('counts nothing for reads or failures', async () => {
      await api.GET('/v1/posts/{postId}/replies', { params: { path: { postId: '11111111-1111-1111-1111-111111111111' } }, ...answer(200) });
      await api.POST('/v1/posts', { body: { text: 'x', audience: { kind: 'everyone', circles: [] } } as never, ...answer(403) });
      expect(aptabase.trackEvent).not.toHaveBeenCalled();
    });
  });
});
