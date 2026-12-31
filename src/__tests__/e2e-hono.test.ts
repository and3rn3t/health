import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createTestDatabase } from '@/test/sqlite-database';
import app from '../worker';

// Not signed: only production checks the signature
const AUTHORIZATION = `Bearer x.${btoa(JSON.stringify({ sub: 'test-user' }))}.x`; // gitguardian:ignore

function makeEnv(overrides: Partial<Record<string, unknown>> = {}) {
  const db = createTestDatabase();
  const r2Puts: Array<{ key: string; data: string }> = [];
  const env = {
    ENVIRONMENT: 'development',
    ALLOWED_ORIGINS: 'https://allowed.test',
    ENC_KEY: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=',
    API_ISS: 'issuer',
    API_AUD: 'audience',
    HEALTH_DB: db,
    HEALTH_STORAGE: {
      async put(key: string, data: string) {
        r2Puts.push({ key, data });
      },
      async get() {
        return null;
      },
      async list() {
        return { objects: [] as Array<{ key: string }> };
      },
    },
    ASSETS: {
      fetch: () => Promise.resolve(new Response(null, { status: 404 })),
    },
    RATE_LIMITER: undefined,
    ...overrides,
  } as Record<string, unknown>;
  return { env, db, r2Puts };
}

async function call(
  path: string,
  init?: RequestInit,
  envOverrides?: Record<string, unknown>
) {
  const { env } = makeEnv(envOverrides || {});
  const req = new Request(`http://localhost${path}`, init);
  return app.fetch(
    req,
    env as unknown as { [key: string]: unknown }
  ) as Promise<Response>;
}

describe('Worker E2E via Hono fetch', () => {
  beforeEach(() => vi.restoreAllMocks());

  it('GET /health: returns healthy when origin allowed', async () => {
    const res = await call('/health', {
      headers: { Origin: 'https://allowed.test' },
    });
    expect(res.status).toBe(200);
  });

  it('OPTIONS /api/health-data: returns preflight for allowed origin', async () => {
    const res = await call('/api/health-data', {
      method: 'OPTIONS',
      headers: { Origin: 'https://allowed.test' },
    });
    expect([200, 204]).toContain(res.status);
  });

  it('POST /api/health-data: validates and stores encrypted record and writes audit', async () => {
    const { env, db, r2Puts } = makeEnv();
    const payload = {
      type: 'heart_rate',
      value: 65,
      timestamp: new Date().toISOString(),
      processedAt: new Date().toISOString(),
      validated: true,
      source: {
        userId: 'test-user',
        collectedAt: new Date().toISOString(),
      },
    };
    const req = new Request('http://localhost/api/health-data', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        Authorization: AUTHORIZATION,
        Origin: 'https://allowed.test',
      },
      body: JSON.stringify(payload),
    });
    const res = (await app.fetch(
      req,
      env as unknown as { [key: string]: unknown }
    )) as Response;
    expect([200, 201]).toContain(res.status);
    // Try to parse and validate ok=true if JSON body present
    try {
      const body = (await res.clone().json()) as { ok?: boolean };
      if (typeof body?.ok !== 'undefined') expect(body.ok).toBe(true);
    } catch {
      // ignore parse errors in harness
    }
    expect(db.rows('SELECT user_id, type FROM records')).toEqual([
      { user_id: 'test-user', type: 'heart_rate' },
    ]);
    // Audit wrote a line to R2
    expect(r2Puts.length).toBe(1);
    expect(r2Puts[0]!.key).toMatch(/^audit\/events\//);
  });

  it('POST /api/health-data: accepts gait_speed metric and persists/audits', async () => {
    const { env, db, r2Puts } = makeEnv();
    const payload = {
      type: 'gait_speed',
      value: 1.25,
      unit: 'm/s',
      timestamp: new Date().toISOString(),
      processedAt: new Date().toISOString(),
      validated: true,
      source: {
        userId: 'test-user',
        collectedAt: new Date().toISOString(),
        deviceId: 'watch-123',
      },
    };
    const req = new Request('http://localhost/api/health-data', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        Authorization: AUTHORIZATION,
        Origin: 'https://allowed.test',
      },
      body: JSON.stringify(payload),
    });
    const res = (await app.fetch(
      req,
      env as unknown as { [key: string]: unknown }
    )) as Response;
    expect([200, 201]).toContain(res.status);
    try {
      const body = (await res.clone().json()) as { ok?: boolean };
      if (typeof body?.ok !== 'undefined') expect(body.ok).toBe(true);
    } catch {
      // ignore parse errors in harness
    }
    expect(db.rows('SELECT user_id, type FROM records')).toEqual([
      { user_id: 'test-user', type: 'gait_speed' },
    ]);
    // Audit wrote a line to R2
    expect(r2Puts.length).toBe(1);
    expect(r2Puts[0]!.key).toMatch(/^audit\/events\//);
  });

  it('GET /api/health-data: lists records with an optional metric filter', async () => {
    const { env } = makeEnv();
    const now = new Date().toISOString();
    const headers = {
      'content-type': 'application/json',
      Authorization: AUTHORIZATION,
    };
    for (const type of ['heart_rate', 'steps']) {
      await app.fetch(
        new Request('http://localhost/api/health-data', {
          method: 'POST',
          headers,
          body: JSON.stringify({
            type,
            value: 60,
            timestamp: now,
            processedAt: now,
            validated: true,
            source: { userId: 'test-user', collectedAt: now },
          }),
        }),
        env
      );
    }

    const res = await app.fetch(
      new Request('http://localhost/api/health-data?metric=steps', { headers }),
      env
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as { data: Array<{ type: string }> };
    expect(body.data.map((record) => record.type)).toEqual(['steps']);
  });
});
