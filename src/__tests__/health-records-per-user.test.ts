/**
 * Health records belong to the signed-in user. These tests run the Worker in production mode with
 * signed tokens, because every other mode skips the signature check.
 */
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { HealthDataProcessor } from '@/lib/enhancedHealthProcessor';
import { purgeOldHealthData } from '@/lib/retention';
import { buildWorkerEnv } from '@/test/factories';
import app from '@/worker';

const ISSUER = 'https://sign-in.test/';
const ANNA = 'auth0|anna';
const BEN = 'auth0|ben';

let keys: CryptoKeyPair;
let store: Map<string, string>;
let limited: string[];

const base64url = (data: string | ArrayBuffer): string => {
  const bytes =
    typeof data === 'string'
      ? new TextEncoder().encode(data)
      : new Uint8Array(data);
  return btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
};

async function tokenFor(sub: string): Promise<string> {
  const head = base64url(JSON.stringify({ alg: 'RS256', kid: 'test' }));
  const exp = Math.floor(Date.now() / 1000) + 600;
  const claims = base64url(JSON.stringify({ sub, iss: ISSUER, exp }));
  const signature = await crypto.subtle.sign(
    'RSASSA-PKCS1-v1_5',
    keys.privateKey,
    new TextEncoder().encode(`${head}.${claims}`)
  );
  return `${head}.${claims}.${base64url(signature)}`;
}

/** Looks like a token for this user, but nobody signed it. */
const forgedTokenFor = (sub: string): string =>
  [
    { alg: 'RS256', kid: 'test' },
    { sub, iss: ISSUER },
  ]
    .map((part) => base64url(JSON.stringify(part)))
    .concat('bm90LXNpZ25lZA')
    .join('.');

const env = (
  overrides: Record<string, unknown> = {}
): Record<string, unknown> =>
  buildWorkerEnv({
    ENVIRONMENT: 'production',
    LOG_SAMPLE_RATE: '0',
    API_ISS: ISSUER,
    API_JWKS_URL: 'https://sign-in.test/jwks.json',
    HEALTH_KV: {
      put: async (key: string, value: string) => void store.set(key, value),
      get: async (key: string) => store.get(key) ?? null,
      delete: async (key: string) => void store.delete(key),
      list: async ({ prefix = '', limit = 1000 }) => ({
        keys: [...store.keys()]
          .filter((name) => name.startsWith(prefix))
          .sort()
          .slice(0, limit)
          .map((name) => ({ name })),
        list_complete: true,
      }),
    },
    RATE_LIMITER: {
      idFromName: (name: string) => name,
      get: (name: string) => ({
        fetch: async () => {
          limited.push(name);
          return Response.json({ ok: true });
        },
      }),
    },
    ...overrides,
  });

async function call(
  path: string,
  token: string | null,
  body?: unknown,
  overrides?: Record<string, unknown>
): Promise<Response> {
  return app.fetch(
    new Request(`https://x.test${path}`, {
      method: body ? 'POST' : 'GET',
      headers: {
        'content-type': 'application/json',
        'CF-Connecting-IP': '203.0.113.7',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    }),
    env(overrides)
  );
}

const now = (): string => new Date().toISOString();

const processed = (userId: string, value = 60): Record<string, unknown> => ({
  type: 'heart_rate',
  value,
  timestamp: now(),
  processedAt: now(),
  validated: true,
  source: { userId, collectedAt: now() },
});

const raw = (userId: string, value = 60): Record<string, unknown> => ({
  type: 'heart_rate',
  value,
  timestamp: now(),
  userId,
});

type Listed = { data: Array<{ value: number; source: { userId: string } }> };

const recordsOf = async (user: string, query = ''): Promise<Listed['data']> => {
  const res = await call(`/api/health-data${query}`, await tokenFor(user));
  expect(res.status).toBe(200);
  return ((await res.json()) as Listed).data;
};

beforeAll(async () => {
  keys = await crypto.subtle.generateKey(
    {
      name: 'RSASSA-PKCS1-v1_5',
      modulusLength: 2048,
      publicExponent: new Uint8Array([1, 0, 1]),
      hash: 'SHA-256',
    },
    true,
    ['sign', 'verify']
  );
});

beforeEach(async () => {
  store = new Map();
  limited = [];
  const jwk = await crypto.subtle.exportKey('jwk', keys.publicKey);
  vi.stubGlobal('fetch', async () =>
    Response.json({ keys: [{ ...jwk, kid: 'test' }] })
  );
});

describe('health records per user', () => {
  it('lists only the records of the signed-in user', async () => {
    await call('/api/health-data', await tokenFor(ANNA), processed(ANNA, 61));
    await call('/api/health-data', await tokenFor(BEN), processed(BEN, 62));

    expect((await recordsOf(ANNA)).map((r) => r.value)).toEqual([61]);
    expect(
      (await recordsOf(BEN, '?metric=heart_rate')).map((r) => r.value)
    ).toEqual([62]);
  });

  it.each([
    ['/api/health-data', processed(ANNA)],
    ['/api/health-data/process', raw(ANNA)],
    ['/api/health-data/batch', { metrics: [raw(ANNA)], uploadedAt: now() }],
  ])(
    '%s keeps a record with its sender, whoever it names',
    async (path, body) => {
      const res = await call(path, await tokenFor(BEN), body);

      expect(res.status).toBe(201);
      expect(await recordsOf(ANNA)).toEqual([]);
      expect((await recordsOf(BEN)).map((r) => r.source.userId)).toEqual([BEN]);
    }
  );

  it.each([
    ['/api/live/gait', 'live:gait', { speed: 1.2, stepFrequency: 110 }],
    [
      '/api/live/balance/result',
      'live:balance_result',
      { overallScore: 80, componentScores: {} },
    ],
  ])('%s keeps a reading with its sender', async (path, prefix, values) => {
    const reading = { ...values, userId: ANNA, capturedAt: now() };
    const res = await call(path, await tokenFor(BEN), reading);

    expect(res.status).toBe(200);
    expect([...store.keys()]).toEqual([
      `${prefix}:${BEN}:${reading.capturedAt}`,
    ]);
    expect([...store.values()].join()).not.toContain(ANNA);
  });

  it('refuses a missing or unsigned token', async () => {
    for (const token of [null, forgedTokenFor(ANNA)]) {
      expect((await call('/api/health-data', token)).status).toBe(401);
      expect(
        (await call('/api/health-data', token, processed(ANNA))).status
      ).toBe(401);
    }
    expect(store.size).toBe(0);
  });

  it('keeps every reading of a batch, also with the same type and time', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const metrics = Array.from({ length: 50 }, (_, i) => raw(ANNA, 50 + i));
    const res = await call('/api/health-data/batch', await tokenFor(ANNA), {
      metrics,
      uploadedAt: now(),
    });
    vi.useRealTimers();

    expect(res.status).toBe(201);
    expect(store.size).toBe(50);
  });
});

describe('what is worked out from the records', () => {
  it('counts only the records of the signed-in user', async () => {
    await call('/api/health-data', await tokenFor(ANNA), processed(ANNA));
    await call('/api/health-data', await tokenFor(BEN), processed(BEN));
    await call('/api/health-data', await tokenFor(BEN), processed(BEN));

    const res = await call(
      `/api/health-data/analytics/${encodeURIComponent(ANNA)}`,
      await tokenFor(ANNA)
    );
    const { analytics } = (await res.json()) as {
      analytics: { totalDataPoints: number };
    };
    expect(analytics.totalDataPoints).toBe(1);
  });

  it('compares a new reading only with earlier ones of its sender', async () => {
    const compare = vi.spyOn(HealthDataProcessor, 'processHealthMetric');
    await call('/api/health-data', await tokenFor(ANNA), processed(ANNA, 61));
    await call('/api/health-data', await tokenFor(BEN), processed(BEN, 62));
    await call('/api/health-data/process', await tokenFor(BEN), raw(ANNA));

    const [, earlier] = compare.mock.calls[0]!;
    compare.mockRestore();
    expect(earlier?.map((record) => record.value)).toEqual([62]);
  });
});

describe('outside production', () => {
  it.each([
    ['/api/health-data', undefined],
    ['/api/health-data', processed(ANNA)],
    ['/api/health-data/process', raw(ANNA)],
    ['/api/health-data/batch', { metrics: [raw(ANNA)], uploadedAt: now() }],
  ])('%s still needs to know the user', async (path, body) => {
    const res = await call(path, null, body, { ENVIRONMENT: 'development' });

    expect(res.status).toBe(401);
    expect(store.size).toBe(0);
  });
});

describe('request limits', () => {
  it('counts a signed-in user by name, after counting the address', async () => {
    await call('/api/health-data', await tokenFor(ANNA));
    expect(limited).toEqual(['address:203.0.113.7', ANNA]);
  });

  it('counts an unsigned token by address only', async () => {
    await call('/api/health-data', forgedTokenFor(ANNA));
    await call('/api/ws-url', forgedTokenFor(BEN));
    expect(limited).toEqual([
      'address:203.0.113.7',
      'address:203.0.113.7',
      '203.0.113.7',
    ]);
  });
});

describe('clean-up', () => {
  it('deletes old records and keeps recent ones', async () => {
    const day = 24 * 60 * 60 * 1000;
    const key = (daysAgo: number): string =>
      `health:auth0%7Canna:heart_rate:${new Date(Date.now() - daysAgo * day).toISOString()}:id`;
    const names = [key(40), key(1)];
    const deleted: string[] = [];

    const result = await purgeOldHealthData(
      { ENVIRONMENT: 'production' },
      {
        list: async () => ({ keys: names.map((name) => ({ name })) }),
        delete: async (name) => void deleted.push(name),
      }
    );

    expect(result).toEqual({ scanned: 2, deleted: 1 });
    expect(deleted).toEqual([names[0]]);
  });
});
