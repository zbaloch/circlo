// The web app's security headers (vercel.json). The Content-Security-Policy allows only the app's own scripts, plus
// WebAssembly compilation for the QR scanner's barcode reader; data goes over https/wss to hosts that aren't named
// here (this repo is public), and the page can't be framed, post forms or be reached through a popup's opener.
declare function require(name: string): unknown;
declare const __dirname: string;

type Rule = { source: string; headers: { key: string; value: string }[] };
const vercel = require('../../vercel.json') as { headers: Rule[] };
const all = vercel.headers.find((r) => r.source === '/(.*)')!;
const header = (key: string) => all.headers.find((h) => h.key === key)?.value;

function directives(csp: string): Record<string, string[]> {
  return Object.fromEntries(
    csp
      .split(';')
      .map((d) => d.trim().split(/\s+/))
      .filter((d) => d[0])
      .map(([name, ...values]) => [name, values]),
  );
}

describe('web app headers', () => {
  const csp = directives(header('Content-Security-Policy') ?? '');

  it('runs only the app’s own scripts: nothing inline, no eval, only WebAssembly compiling', () => {
    expect(csp['script-src']).toEqual(["'self'", "'wasm-unsafe-eval'"]);
    expect(csp['default-src']).toEqual(["'self'"]);
    expect(csp['object-src']).toEqual(["'none'"]);
    expect(csp['base-uri']).toEqual(["'none'"]);
    expect(csp['worker-src']).toEqual(["'self'", 'blob:']);
    for (const values of Object.values(csp)) {
      expect(values).not.toContain("'unsafe-eval'");
    }
  });

  it('can’t be framed or post forms anywhere, and upgrades any http request', () => {
    expect(csp['frame-ancestors']).toEqual(["'none'"]);
    expect(csp['frame-src']).toEqual(["'none'"]);
    expect(csp['form-action']).toEqual(["'none'"]);
    expect(csp['upgrade-insecure-requests']).toEqual([]);
    expect(header('X-Frame-Options')).toBe('DENY');
    expect(header('Cross-Origin-Opener-Policy')).toBe('same-origin');
  });

  it('loads data and media over https only, naming no host', () => {
    expect(csp['connect-src']).toEqual(["'self'", 'https:', 'wss:']);
    expect(csp['img-src']).toEqual(["'self'", 'data:', 'blob:', 'https:']);
    expect(csp['media-src']).toEqual(["'self'", 'blob:', 'https:']);
    expect(csp['style-src']).toEqual(["'self'", "'unsafe-inline'"]);
    expect(csp['font-src']).toEqual(["'self'", 'data:']);
  });

  it('lets the page use the camera and microphone itself (calls, QR codes) and nothing else sensitive', () => {
    const allowed = Object.fromEntries((header('Permissions-Policy') ?? '').split(',').map((p) => p.trim().split('=')));
    expect(allowed).toEqual({
      camera: '(self)',
      microphone: '(self)',
      geolocation: '()',
      'interest-cohort': '()',
      'display-capture': '()',
      payment: '()',
      usb: '()',
    });
  });

  // Owner 2026-12-12: the web app stays out of search results (it's a sign-in screen to a search engine; the public
  // site is www.hellocirclo.com). Every response says noindex. No robots.txt may block it: a crawler that isn't
  // allowed to fetch a page never sees its noindex and can still list the bare address.
  it('asks search engines not to list any page of the web app', () => {
    expect(header('X-Robots-Tag')).toBe('noindex, nofollow');
    const fs = require('fs') as { existsSync(p: string): boolean; readFileSync(p: string, enc: 'utf8'): string };
    const robots = `${__dirname}/../../public/robots.txt`;
    if (fs.existsSync(robots)) expect(fs.readFileSync(robots, 'utf8')).not.toMatch(/^\s*Disallow:\s*\/\s*$/m);
  });

  it('keeps the other protections', () => {
    expect(header('X-Content-Type-Options')).toBe('nosniff');
    expect(header('Referrer-Policy')).toBe('no-referrer');
    expect(header('Strict-Transport-Security')).toBe('max-age=63072000; includeSubDomains');
  });
});
