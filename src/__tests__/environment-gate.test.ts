/** Only the copy on a developer's own computer works without a sign-in. */
import { describe, expect, it } from 'vitest';
import { buildWorkerEnv } from '@/test/factories';
import app from '@/worker';

const PUBLIC_COPIES: [string, string | undefined][] = [
  ['production', 'production'],
  ['preview', 'preview'],
  ['a misspelled name', 'Development'],
  ['an empty name', ''],
  ['no name at all', undefined],
];

const call = async (
  path: string,
  ENVIRONMENT: string | undefined,
  init?: RequestInit
): Promise<Response> =>
  app.fetch(
    new Request(`https://x.test${path}`, init),
    buildWorkerEnv({
      ENVIRONMENT,
      LOG_SAMPLE_RATE: '0',
      DEVICE_JWT_SECRET: 'test-secret',
      HEALTH_WEBSOCKET: {},
    })
  );

const askDeviceToken = async (
  ENVIRONMENT: string | undefined
): Promise<Response> =>
  call('/api/device/auth', ENVIRONMENT, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ userId: 'someone', clientType: 'ios_app' }),
  });

describe.each(PUBLIC_COPIES)('with %s as the environment', (_, name) => {
  it('refuses the API without a token', async () => {
    expect((await call('/api/health-data', name)).status).toBe(401);
  });

  it('gives nobody a device token', async () => {
    expect((await askDeviceToken(name)).status).toBe(401);
  });

  it('refuses the live socket', async () => {
    const res = await call('/ws', name, { headers: { upgrade: 'websocket' } });
    expect(res.status).toBe(401);
  });

  it('refuses the sign-in service check', async () => {
    expect((await call('/auth0/health', name)).status).toBe(401);
  });
});

describe('on a developer computer', () => {
  it('works without a sign-in', async () => {
    expect((await askDeviceToken('development')).status).toBe(200);
  });
});
