import { describe, expect, it, vi } from 'vitest';
import app from '../worker';

const SHELL_HTML =
  '<html><head></head><body><div id="root"></div></body></html>';

// Like the real assets binding, only '/' has a file behind it. The static asset
// middleware asks for the original path first and falls through on a 404.
function makeEnv(respond: () => Response) {
  const fetch = vi.fn(async (req: Request) =>
    new URL(req.url).pathname === '/'
      ? respond()
      : new Response('not found', { status: 404 })
  );
  return {
    fetch,
    env: {
      ENVIRONMENT: 'development',
      ALLOWED_ORIGINS: 'https://allowed.test',
      ASSETS: { fetch },
    },
  };
}

const okShell = () =>
  new Response(SHELL_HTML, { headers: { 'content-type': 'text/html' } });

describe('worker: routes that serve the SPA shell', () => {
  it.each(['/callback?code=abc&state=xyz', '/demo'])(
    'GET %s loads the shell from a fixed URL, not the request host',
    async (path) => {
      const { env, fetch } = makeEnv(okShell);
      const res = await app.fetch(new Request(`https://evil.test${path}`), env);

      expect(res.status).toBe(200);
      expect(await res.text()).toContain('<div id="root">');
      const shellRequests = fetch.mock.calls
        .map(([req]) => new URL(req.url))
        .filter((url) => url.pathname === '/');
      expect(shellRequests).toHaveLength(1);
      expect(shellRequests[0]!.host).not.toBe('evil.test');
      expect(shellRequests[0]!.search).toBe('');
    }
  );

  it('GET /demo injects the demo user into the shell', async () => {
    const { env } = makeEnv(okShell);
    const res = await app.fetch(new Request('https://x.test/demo'), env);
    expect(await res.text()).toContain('vitalsense-demo-mode');
  });

  it('GET /callback without code or state redirects home', async () => {
    const { env, fetch } = makeEnv(okShell);
    const res = await app.fetch(new Request('https://x.test/callback'), env);
    expect(res.status).toBe(302);
    expect(res.headers.get('location')).toBe('/');
    expect(fetch).not.toHaveBeenCalled();
  });

  it.each(['/callback?code=abc', '/demo'])(
    'GET %s returns 500 when the shell is missing',
    async (path) => {
      const { env } = makeEnv(() => new Response('nope', { status: 404 }));
      const res = await app.fetch(new Request(`https://x.test${path}`), env);
      expect(res.status).toBe(500);
    }
  );

  it('never looks up a WebSocket request as a file', async () => {
    const { env, fetch } = makeEnv(okShell);
    await app.fetch(
      new Request('https://x.test/ws', { headers: { upgrade: 'websocket' } }),
      env
    );
    expect(fetch).not.toHaveBeenCalled();
  });
});
