/**
 * Live gait & balance ingestion routes.
 *
 * Endpoints:
 *  POST /api/live/gait
 *  POST /api/live/gait/batch
 *  POST /api/live/balance/progress
 *  POST /api/live/balance/result
 *  GET  /api/live/gait/recent
 *  GET  /api/live/balance/recent
 */
import { summarizeGaitSnapshots } from '@/lib/liveGaitSummaries';
import {
  liveBalanceProgressSchema,
  liveBalanceResultSchema,
  liveGaitSnapshotBatchSchema,
  liveGaitSnapshotSchema,
  type LiveGaitSnapshot,
  type LiveGaitSnapshotBatch,
} from '@/schemas/health';
import { Hono } from 'hono';
import {
  broadcastUserLiveEvent,
  deriveRateLimitKey,
  getVerifiedAuthSub,
  log,
  rateLimitDO,
  shouldSample,
} from '../helpers';
import { listRecords, saveRecords, type NewRecord } from '../records';
import type { Env } from '../types';

const route = new Hono<{ Bindings: Env }>();

/** A snapshot is known by its time, so sending it again does not store it twice. */
const gaitRecord = (snapshot: LiveGaitSnapshot): NewRecord => ({
  id: snapshot.capturedAt,
  type: 'gait_snapshot',
  recordedAt: snapshot.capturedAt,
  ttlSeconds: 3600,
  value: snapshot,
});

// ---------------------------------------------------------------------------
// Live gait snapshot ingestion
// ---------------------------------------------------------------------------

route.post('/api/live/gait', async (c) => {
  const sub = await getVerifiedAuthSub(c);
  if (!sub) return c.json({ error: 'unauthorized' }, 401);
  const rlKey = await deriveRateLimitKey(c);
  if (!(await rateLimitDO(c, `gait:${rlKey}`, 120)))
    return c.json({ error: 'rate_limited' }, 429);
  let body: unknown;
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: 'invalid_json' }, 400);
  }
  const parsed = liveGaitSnapshotSchema.safeParse(body);
  if (!parsed.success)
    return c.json(
      { error: 'validation_error', details: parsed.error.flatten() },
      400
    );
  const data = { ...parsed.data, userId: sub };
  try {
    await saveRecords(c.env, sub, 'live_gait', [gaitRecord(data)]);
  } catch (e) {
    log.warn('store_live_gait_failed', { error: (e as Error).message });
  }
  if (shouldSample(c))
    log.info('live_gait_snapshot', {
      userId: '[redacted]',
      capturedAt: data.capturedAt,
    });
  try {
    await broadcastUserLiveEvent(c, sub, {
      type: 'live_health_update',
      subtype: 'gait_snapshot',
      snapshot: data,
      timestamp: new Date().toISOString(),
    });
  } catch (e) {
    log.warn('ws_broadcast_gait_failed', { error: (e as Error).message });
  }
  return c.json({ ok: true });
});

// Batched gait snapshots
route.post('/api/live/gait/batch', async (c) => {
  const sub = await getVerifiedAuthSub(c);
  if (!sub) return c.json({ error: 'unauthorized' }, 401);
  const rlKey = await deriveRateLimitKey(c);
  if (!(await rateLimitDO(c, `gait-batch:${rlKey}`, 30)))
    return c.json({ error: 'rate_limited' }, 429);
  let body: unknown;
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: 'invalid_json' }, 400);
  }
  const parsed = liveGaitSnapshotBatchSchema.safeParse(body);
  if (!parsed.success)
    return c.json(
      { error: 'validation_error', details: parsed.error.flatten() },
      400
    );
  const batch: LiveGaitSnapshotBatch = parsed.data;
  let stored = 0;
  try {
    await saveRecords(
      c.env,
      sub,
      'live_gait',
      batch.snapshots.map((snap) => gaitRecord({ ...snap, userId: sub }))
    );
    stored = c.env.HEALTH_DB ? batch.snapshots.length : 0;
  } catch (e) {
    log.warn('store_live_gait_batch_failed', { error: (e as Error).message });
  }
  const last = batch.snapshots[batch.snapshots.length - 1];
  try {
    await broadcastUserLiveEvent(c, sub, {
      type: 'live_health_update',
      subtype: 'gait_batch',
      count: batch.snapshots.length,
      lastSnapshot: last,
      timestamp: new Date().toISOString(),
    });
  } catch (e) {
    log.warn('ws_broadcast_gait_batch_failed', {
      error: (e as Error).message,
    });
  }
  return c.json({ ok: true, stored });
});

// Balance progress (live stream)
route.post('/api/live/balance/progress', async (c) => {
  const sub = await getVerifiedAuthSub(c);
  if (!sub) return c.json({ error: 'unauthorized' }, 401);
  const rlKey = await deriveRateLimitKey(c);
  if (!(await rateLimitDO(c, `balance:${rlKey}`, 120)))
    return c.json({ error: 'rate_limited' }, 429);
  let body: unknown;
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: 'invalid_json' }, 400);
  }
  const parsed = liveBalanceProgressSchema.safeParse(body);
  if (!parsed.success)
    return c.json(
      { error: 'validation_error', details: parsed.error.flatten() },
      400
    );
  const data = { ...parsed.data, userId: sub };
  if (shouldSample(c))
    log.info('balance_progress', {
      capturedAt: data.capturedAt,
    });
  try {
    await broadcastUserLiveEvent(c, sub, {
      type: 'live_health_update',
      subtype: 'balance_progress',
      progress: data,
      timestamp: new Date().toISOString(),
    });
  } catch (e) {
    log.warn('ws_broadcast_balance_progress_failed', {
      error: (e as Error).message,
    });
  }
  return c.json({ ok: true });
});

// Balance result (final score)
route.post('/api/live/balance/result', async (c) => {
  const sub = await getVerifiedAuthSub(c);
  if (!sub) return c.json({ error: 'unauthorized' }, 401);
  const rlKey = await deriveRateLimitKey(c);
  if (!(await rateLimitDO(c, `balance-result:${rlKey}`, 30)))
    return c.json({ error: 'rate_limited' }, 429);
  let body: unknown;
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: 'invalid_json' }, 400);
  }
  const parsed = liveBalanceResultSchema.safeParse(body);
  if (!parsed.success)
    return c.json(
      { error: 'validation_error', details: parsed.error.flatten() },
      400
    );
  const data = { ...parsed.data, userId: sub };
  try {
    await saveRecords(c.env, sub, 'live_balance', [
      {
        id: data.capturedAt,
        type: 'balance_result',
        recordedAt: data.capturedAt,
        ttlSeconds: 7 * 24 * 3600,
        value: data,
      },
    ]);
  } catch (e) {
    log.warn('store_balance_result_failed', { error: (e as Error).message });
  }
  if (shouldSample(c))
    log.info('balance_result', { capturedAt: data.capturedAt });
  try {
    await broadcastUserLiveEvent(c, sub, {
      type: 'live_health_update',
      subtype: 'balance_result',
      result: data,
      timestamp: new Date().toISOString(),
    });
  } catch (e) {
    log.warn('ws_broadcast_balance_result_failed', {
      error: (e as Error).message,
    });
  }
  return c.json({ ok: true });
});

// ---------------------------------------------------------------------------
// Reading live data back
// ---------------------------------------------------------------------------

/** `limit` from the address: a whole number from 1 to `max`, or the usual one. */
function limitFrom(url: string, usual: number, max: number): number {
  const asked = Number(new URL(url).searchParams.get('limit') ?? usual);
  return Number.isInteger(asked) && asked > 0 ? Math.min(asked, max) : usual;
}

route.get('/api/live/gait/recent', async (c) => {
  const sub = await getVerifiedAuthSub(c);
  if (!sub) return c.json({ error: 'unauthorized' }, 401);
  if (!c.env.HEALTH_DB) return c.json({ error: 'storage_unavailable' }, 503);
  const page = await listRecords(c.env, sub, 'live_gait', {
    limit: limitFrom(c.req.url, 50, 200),
  });
  const snapshots = page.values.filter(
    (value): value is LiveGaitSnapshot => value !== null
  );
  const summary = summarizeGaitSnapshots(snapshots);
  return c.json({
    ok: true,
    userId: sub,
    count: snapshots.length,
    snapshots: summary.ordered,
    rolling: summary.rolling,
    trend: summary.trend,
    trends: summary.trends,
  });
});

route.get('/api/live/balance/recent', async (c) => {
  const sub = await getVerifiedAuthSub(c);
  if (!sub) return c.json({ error: 'unauthorized' }, 401);
  if (!c.env.HEALTH_DB) return c.json({ error: 'storage_unavailable' }, 503);
  const page = await listRecords(c.env, sub, 'live_balance', {
    limit: limitFrom(c.req.url, 20, 50),
  });
  return c.json({
    ok: true,
    userId: sub,
    results: page.values.filter((value) => value !== null),
  });
});

export { route as liveRoutes };
