/** Only the copy on a developer's own computer works without a sign-in. */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { buildWorkerEnv } from '@/test/factories';
import {
  createTestSignIn,
  SIGN_IN_ENV,
  type TestSignIn,
} from '@/test/signed-tokens';
import app from '@/worker';

const PUBLIC_COPIES: [string, string | undefined][] = [
  ['production', 'production'],
  ['preview', 'preview'],
  ['a misspelled name', 'Development'],
  ['an empty name', ''],
  ['no name at all', undefined],
];

const ANNA = 'auth0|anna';
const JSON_HEADERS = { 'content-type': 'application/json' };
const DEMO = '/api/health-data/analytics/demo-user-vitalsense';

let signIn: TestSignIn;
let socketNames: string[] = [];

const call = async (
  path: string,
  ENVIRONMENT: string | undefined,
  init?: RequestInit
): Promise<Response> =>
  app.fetch(
    new Request(`https://x.test${path}`, init),
    buildWorkerEnv({
      ...SIGN_IN_ENV,
      ENVIRONMENT,
      LOG_SAMPLE_RATE: '0',
      DEVICE_JWT_SECRET: 'test-secret',
      HEALTH_WEBSOCKET: {
        idFromName: (name: string) => name,
        get: (name: string) => ({
          fetch: async () => {
            socketNames.push(name);
            return new Response('connected');
          },
        }),
      },
    })
  );

const asAnna = async (init: RequestInit = {}): Promise<RequestInit> => ({
  ...init,
  headers: {
    ...JSON_HEADERS,
    Authorization: `Bearer ${await signIn.tokenFor(ANNA)}`,
  },
});

const deviceTokenRequest = (userId: string): RequestInit => ({
  method: 'POST',
  headers: JSON_HEADERS,
  body: JSON.stringify({ userId, clientType: 'ios_app' }),
});

const mismatch: RequestInit = {
  method: 'POST',
  headers: JSON_HEADERS,
  body: JSON.stringify({ gaitLocal: 'gate-1', gaitRemote: 'gate-2' }),
};

beforeAll(async () => {
  signIn = await createTestSignIn();
  vi.stubGlobal('fetch', signIn.fetchKeys);
});

afterAll(() => vi.unstubAllGlobals());

describe.each(PUBLIC_COPIES)('with %s as the environment', (_, name) => {
  it.each(['/api/health-data', '/api/auth0/health', '/auth0/health'])(
    'refuses %s without a token',
    async (path) => {
      expect((await call(path, name)).status).toBe(401);
    }
  );

  it.each(['/api/auth0/health', '/auth0/health'])(
    'answers %s for a signed-in user',
    async (path) => {
      expect((await call(path, name, await asAnna())).status).toBe(200);
    }
  );

  it('gives a device token only for the signed-in user', async () => {
    const path = '/api/device/auth';
    const status = async (init: RequestInit): Promise<number> =>
      (await call(path, name, init)).status;

    expect(await status(deviceTokenRequest(ANNA))).toBe(401);
    expect(await status(await asAnna(deviceTokenRequest('ben')))).toBe(403);
    expect(await status(await asAnna(deviceTokenRequest(ANNA)))).toBe(200);
  });

  it('refuses the live socket without a token', async () => {
    socketNames = [];
    const res = await call('/ws', name, { headers: { upgrade: 'websocket' } });
    expect(res.status).toBe(401);
    expect(socketNames).toEqual([]);
  });

  it.each([
    ['GET', '/api/_selftest'],
    ['GET', '/api/_error'],
    ['GET', '/api/_analytics_ping'],
    ['GET', '/api/_diagnostics'],
    ['GET', '/api/_diagnostics/ping'],
    ['GET', '/api/_ratelimit'],
    ['GET', '/api/_audit'],
    ['POST', '/api/_purge'],
    ['GET', '/api/_debug/version-mismatch-events'],
  ])('has no developer tool at %s %s', async (method, path) => {
    const res = await call(path, name, await asAnna({ method }));
    expect(res.status).toBe(404);
  });

  it('gives no demo numbers to someone who asks for them', async () => {
    const init = await asAnna();
    const headers = { ...init.headers, 'X-Demo-Mode': 'true' };
    expect((await call(DEMO, name, { headers })).status).toBe(403);
  });

  it('tells the website to sign in and to keep settings in the browser', async () => {
    const config = await (await call('/app-config.js', name)).text();
    expect(config).toContain('"enableAuth":true');
    expect(config).toContain('__VITALSENSE_KV_MODE = "local"');
  });
});

describe("on a developer's own computer", () => {
  const name = 'development';

  it('gives a device token without a sign-in', async () => {
    const res = await call('/api/device/auth', name, deviceTokenRequest(ANNA));
    expect(res.status).toBe(200);
  });

  it.each(['/api/auth0/health', '/auth0/health'])(
    'answers %s without a sign-in',
    async (path) => {
      expect((await call(path, name)).status).toBe(200);
    }
  );

  it('says at the socket address which copy this is', async () => {
    expect(await (await call('/ws', name)).text()).toContain('"debug"');
    expect(await (await call('/ws', 'production')).text()).not.toContain(
      '"debug"'
    );
  });

  it('opens the live socket without a sign-in', async () => {
    socketNames = [];
    await call('/ws', name, { headers: { upgrade: 'websocket' } });
    expect(socketNames).toEqual(['dev-local']);
  });

  it('keeps version mismatches for the developer to read', async () => {
    await call('/api/client-analytics/version-mismatch', name, mismatch);
    const res = await call('/api/_debug/version-mismatch-events', name);
    expect(await res.text()).toContain('gate-1');
  });

  it('gives the demo numbers', async () => {
    const res = await call(DEMO, name, { headers: { 'X-Demo-Mode': 'true' } });
    expect(res.status).toBe(200);
  });

  it('tells the website to use the server for settings', async () => {
    const config = await (await call('/app-config.js', name)).text();
    expect(config).toContain('"enableAuth":false');
    expect(config).toContain('__VITALSENSE_KV_MODE = "network"');
  });
});

describe('the export of what the server holds', () => {
  it('names the user, and claims no two-factor sign-in', async () => {
    const res = await call('/api/user/export', 'production', await asAnna());
    const bundle = (await res.json()) as Record<string, unknown>;
    expect(bundle.userId).toBe(ANNA);
    expect(bundle).not.toHaveProperty('twoFactor');
  });
});
