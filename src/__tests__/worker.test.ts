import { beforeEach, describe, expect, it, vi } from 'vitest';
import { decryptJSON, getAesKey } from '../lib/security';
import app from '../worker';

const ASSETS_404 = {
  fetch: async (req: Request) => {
    // touch param to avoid unused warnings
    // eslint-disable-next-line @typescript-eslint/no-unused-expressions
    req;
    return new Response('not found', { status: 404 });
  },
};

function makeEnv(overrides: Record<string, unknown> = {}) {
  return {
    ENVIRONMENT: 'development',
    ALLOWED_ORIGINS: 'https://allowed.test',
    ASSETS: ASSETS_404,
    ...overrides,
  };
}

describe('worker: core routes and middleware', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('GET /health returns healthy JSON', async () => {
    const req = new Request('https://x.test/health');
    const res = await app.fetch(req, makeEnv());
    expect(res.status).toBe(200);
    const json = (await res.json()) as { status: string };
    expect(json.status).toBe('healthy');
  });

  it('POST /api/health-data response includes security headers from middleware', async () => {
    const env = makeEnv({
      HEALTH_KV: {
        put: async () => {},
      },
    });
    const payload = {
      type: 'heart_rate',
      value: 72,
      timestamp: new Date().toISOString(),
      processedAt: new Date().toISOString(),
      validated: true,
      source: {
        userId: 'test-user',
        collectedAt: new Date().toISOString(),
      },
    };
    const req = new Request('https://x.test/api/health-data', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        Authorization: `Bearer fake.${btoa(JSON.stringify({ sub: 'test-user' }))}.nosig`, // gitguardian:ignore
      },
      body: JSON.stringify(payload),
    });
    const res = await app.fetch(req, env);
    expect(res.status).toBe(201);
    // Security headers applied by global middleware
    expect(res.headers.get('X-Frame-Options')).toBe('DENY');
    expect(res.headers.get('X-Content-Type-Options')).toBe('nosniff');
    const csp = res.headers.get('Content-Security-Policy') || '';
    expect(csp).toContain("script-src 'self'");
    expect(res.headers.get('X-Correlation-Id')).toBeTruthy();
  });

  it('OPTIONS preflight sets CORS for allowed origin', async () => {
    const req = new Request('https://x.test/api/health-data', {
      method: 'OPTIONS',
      headers: { Origin: 'https://allowed.test' },
    });
    const res = await app.fetch(req, makeEnv());
    expect(res.status).toBe(204);
    expect(res.headers.get('Access-Control-Allow-Origin')).toBe(
      'https://allowed.test'
    );
    expect(res.headers.get('Vary')).toBe('Origin');
  });

  it('API rate limiting returns 429 when Rate Limiter DO denies', async () => {
    const limiterResp = new Response(JSON.stringify({ ok: false }), {
      status: 429,
      headers: { 'content-type': 'application/json' },
    });
    const env = makeEnv({
      RATE_LIMITER: {
        idFromName: (name: string) => ({ name }),
        get: () => ({ fetch: async () => limiterResp }),
      },
    });
    const req = new Request(
      'https://x.test/api/health-data?from=2020-01-01T00:00:00.000Z',
      { headers: { Authorization: 'Bearer test.test.fake' } } // gitguardian:ignore
    );
    const res = await app.fetch(req, env);
    expect(res.status).toBe(429);
    const body = (await res.json()) as { error: string };
    expect(body.error).toBe('rate_limited');
  });

  it('POST /api/health-data validates, writes to KV with encryption when ENC_KEY set', async () => {
    // Capture KV writes
    const puts: Array<{ key: string; value: string; ttl?: number }> = [];
    const ENC_KEY = 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=';
    const env = makeEnv({
      ENC_KEY,
      HEALTH_KV: {
        put: async (
          key: string,
          value: string,
          opts?: { expirationTtl?: number }
        ) => {
          puts.push({ key, value, ttl: opts?.expirationTtl });
        },
      },
      // Allow API middleware to proceed (no DO => in-memory limiter allows burst)
    });

    const payload = {
      type: 'heart_rate',
      value: 72,
      timestamp: new Date().toISOString(),
      processedAt: new Date().toISOString(),
      validated: true,
      alert: null,
      source: {
        userId: 'test-user',
        collectedAt: new Date().toISOString(),
      },
    };
    const req = new Request('https://x.test/api/health-data', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        Authorization: `Bearer fake.${btoa(JSON.stringify({ sub: 'test-user' }))}.nosig`, // gitguardian:ignore
      },
      body: JSON.stringify(payload),
    });
    const res = await app.fetch(req, env);
    expect(res.status).toBe(201);
    const body = (await res.json()) as { ok: boolean };
    expect(body.ok).toBe(true);
    expect(puts.length).toBe(1);
    const { key, value, ttl } = puts[0]!;
    expect(key).toContain(`health:test-user:${payload.type}:`);
    // TTL capped in non-production (<= 2 days)
    expect(typeof ttl).toBe('number');
    expect((ttl as number) <= 2 * 24 * 60 * 60).toBe(true);
    // Verify ciphertext can be decrypted back to payload
    const keyObj = await getAesKey(ENC_KEY);
    const roundtrip = await decryptJSON<typeof payload>(keyObj, value);
    expect(roundtrip).toMatchObject(payload);
  });

  it('GET /api/health-data returns 400 on invalid query params', async () => {
    const req = new Request('https://x.test/api/health-data?from=not-a-date');
    const res = await app.fetch(req, makeEnv());
    expect(res.status).toBe(400);
    const json = (await res.json()) as { error: string };
    expect(json.error).toBe('validation_error');
  });
});

const ASSETS_SHELL_ONLY = {
  fetch: async (req: Request): Promise<Response> => {
    if (new URL(req.url).pathname !== '/') {
      return new Response('not found', { status: 404 });
    }
    return new Response('<!doctype html><div id="root"></div>', {
      headers: { 'Content-Type': 'text/html; charset=utf-8' },
    });
  },
};

describe('worker: SPA catch-all', () => {
  it.each(['/fall-risk', '/settings', '/gait-analysis', '/no-such-page'])(
    'serves the app shell for the client route %s',
    async (path) => {
      const req = new Request(`https://x.test${path}`);
      const res = await app.fetch(req, makeEnv({ ASSETS: ASSETS_SHELL_ONLY }));
      expect(res.status).toBe(200);
      expect(res.headers.get('Content-Type')).toContain('text/html');
    }
  );

  it.each([
    '/icons/icon-512x512.png',
    '/screenshots/desktop-home.png',
    '/js/index-abc123.js',
    '/css/missing.css',
    '/robots.txt',
  ])(
    'answers 404, not the app shell, for the missing file %s',
    async (path) => {
      const req = new Request(`https://x.test${path}`);
      const res = await app.fetch(req, makeEnv({ ASSETS: ASSETS_SHELL_ONLY }));
      expect(res.status).toBe(404);
      expect(res.headers.get('Content-Type') ?? '').not.toContain('text/html');
    }
  );
});
