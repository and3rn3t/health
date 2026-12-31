/**
 * Health records belong to the signed-in user. These tests run the Worker in production mode with
 * signed tokens, because every other mode skips the signature check.
 */
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { HealthDataProcessor } from '@/lib/enhancedHealthProcessor';
import { buildWorkerEnv } from '@/test/factories';
import {
  base64url,
  createTestSignIn,
  ISSUER,
  SIGN_IN_ENV,
  type TestSignIn,
} from '@/test/signed-tokens';
import { createTestDatabase, type TestDatabase } from '@/test/sqlite-database';
import type { ProcessedHealthData } from '@/schemas/health';
import app from '@/worker';
import { saveHealthData } from '@/worker/records';
import type { Env } from '@/worker/types';

const ANNA = 'auth0|anna';
const BEN = 'auth0|ben';

let signIn: TestSignIn;
let db: TestDatabase;
let limited: string[];

const tokenFor = (sub: string): Promise<string> => signIn.tokenFor(sub);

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
    ...SIGN_IN_ENV,
    HEALTH_DB: db,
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

interface StoredRow {
  user_id: string;
  collection: string;
  id: string;
  payload: string;
}

const stored = (): StoredRow[] => db.rows('SELECT * FROM records');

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
  signIn = await createTestSignIn();
});

beforeEach(() => {
  db = createTestDatabase();
  limited = [];
  vi.stubGlobal('fetch', signIn.fetchKeys);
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
    ['/api/live/gait', 'live_gait', { speed: 1.2, stepFrequency: 110 }],
    [
      '/api/live/balance/result',
      'live_balance',
      { overallScore: 80, componentScores: {} },
    ],
  ])('%s keeps a reading with its sender', async (path, collection, values) => {
    const reading = { ...values, userId: ANNA, capturedAt: now() };
    const res = await call(path, await tokenFor(BEN), reading);

    expect(res.status).toBe(200);
    await call(path, await tokenFor(BEN), reading);
    expect(stored()).toMatchObject([
      { user_id: BEN, collection, id: reading.capturedAt },
    ]);
    expect(stored()[0]!.payload).not.toContain(ANNA);
  });

  it('refuses a missing or unsigned token', async () => {
    for (const token of [null, forgedTokenFor(ANNA)]) {
      expect((await call('/api/health-data', token)).status).toBe(401);
      expect(
        (await call('/api/health-data', token, processed(ANNA))).status
      ).toBe(401);
    }
    expect(stored()).toHaveLength(0);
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
    expect(stored()).toHaveLength(50);
    // The number of queries must not grow with the batch: Cloudflare limits them per request
    expect(db.ran()).toBe(2);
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
    expect(stored()).toHaveLength(0);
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

describe('with 200 stored readings', () => {
  const minutesAgo = (minutes: number): string =>
    new Date(Date.now() - minutes * 60_000).toISOString();
  type Page = {
    data: Array<{ value: number; type: string }>;
    nextCursor?: string;
    hasMore: boolean;
  };

  /** Reading n is n minutes old. The odd ones are steps, and Ben has one that is newer. */
  beforeEach(async () => {
    await saveHealthData(
      env() as Env,
      ANNA,
      Array.from({ length: 200 }, (_, n) => ({
        ...(processed(ANNA, n) as ProcessedHealthData),
        type: n % 2 ? 'steps' : 'heart_rate',
        processedAt: minutesAgo(n),
      }))
    );
    await call('/api/health-data', await tokenFor(BEN), processed(BEN, 999));
  });

  const pageOf = async (query: string): Promise<Page> =>
    (
      await call(`/api/health-data?${query}`, await tokenFor(ANNA))
    ).json() as Promise<Page>;
  const valuesOf = (page: Page): number[] => page.data.map((r) => r.value);

  it('lists the newest first, whatever their type', async () => {
    const page = await pageOf('limit=4');
    expect(valuesOf(page)).toEqual([0, 1, 2, 3]);
    expect(page.hasMore).toBe(true);
  });

  it('lists the newest of one type', async () => {
    expect(valuesOf(await pageOf('limit=3&metric=steps'))).toEqual([1, 3, 5]);
  });

  it('finds old readings by their date', async () => {
    const range = `from=${minutesAgo(152.5)}&to=${minutesAgo(149.5)}`;
    expect(valuesOf(await pageOf(range))).toEqual([150, 151, 152]);
  });

  it('gives every reading once over all pages', async () => {
    const seen: number[] = [];
    let cursor = '';
    do {
      const page = await pageOf(`limit=60${cursor}`);
      seen.push(...valuesOf(page));
      cursor = page.nextCursor ? `&cursor=${page.nextCursor}` : '';
    } while (cursor);
    expect(seen).toEqual(Array.from({ length: 200 }, (_, n) => n));
  });

  it('refuses a cursor it did not give', async () => {
    const path = '/api/health-data?cursor=nonsense';
    expect((await call(path, await tokenFor(ANNA))).status).toBe(400);
  });

  it('works out the analytics from the newest of every type', async () => {
    const res = await call(
      `/api/health-data/analytics/${encodeURIComponent(ANNA)}`,
      await tokenFor(ANNA)
    );
    const { analytics } = (await res.json()) as {
      analytics: { lastUpdated: string; metricTypes: string[] };
    };
    expect(Date.now() - Date.parse(analytics.lastUpdated)).toBeLessThan(60_000);
    expect(analytics.metricTypes.sort()).toEqual(['heart_rate', 'steps']);
  });
});

describe('recent live readings', () => {
  const at = (second: number): string =>
    new Date(Date.UTC(2026, 0, 1, 0, 0, second)).toISOString();

  it.each([
    ['', 50],
    ['?limit=3', 3],
    ['?limit=-1', 50],
    ['?limit=all', 50],
  ])('gives the newest snapshots for "%s"', async (query, count) => {
    const token = await tokenFor(ANNA);
    const snapshots = Array.from({ length: 60 }, (_, n) => ({
      speed: 1,
      stepFrequency: n,
      capturedAt: at(n),
    }));
    // A batch holds at most 50
    for (const part of [snapshots.slice(0, 30), snapshots.slice(30)]) {
      await call('/api/live/gait/batch', token, { snapshots: part });
    }

    const res = await call(`/api/live/gait/recent${query}`, token);
    const body = (await res.json()) as {
      snapshots: Array<{ capturedAt: string }>;
    };
    expect(body.snapshots.map((s) => s.capturedAt).sort()).toEqual(
      snapshots.slice(-count).map((s) => s.capturedAt)
    );
  });

  it('gives the newest balance results first', async () => {
    const token = await tokenFor(ANNA);
    for (const second of [2, 3, 1]) {
      await call('/api/live/balance/result', token, {
        overallScore: second,
        componentScores: {},
        capturedAt: at(second),
      });
    }
    const res = await call('/api/live/balance/recent?limit=2', token);
    const { results } = (await res.json()) as {
      results: Array<{ overallScore: number }>;
    };
    expect(results.map((r) => r.overallScore)).toEqual([3, 2]);
  });
});

describe('records past their time', () => {
  const DAY = 24 * 60 * 60 * 1000;

  it('are not shown, and the nightly clean-up deletes them', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: Date.now() - 31 * DAY });
    await call('/api/health-data', await tokenFor(ANNA), processed(ANNA, 1));
    vi.useRealTimers();
    await call('/api/health-data', await tokenFor(ANNA), processed(ANNA, 2));

    expect((await recordsOf(ANNA)).map((r) => r.value)).toEqual([2]);
    expect(stored()).toHaveLength(2);

    await app.scheduled({}, env() as Env);
    expect(stored()).toHaveLength(1);
    expect((await recordsOf(ANNA)).map((r) => r.value)).toEqual([2]);
  });
});
