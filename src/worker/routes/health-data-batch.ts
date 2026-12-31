/**
 * Health data processing routes (single + batch).
 *
 * Endpoints:
 *  POST /api/health-data/process
 *  POST /api/health-data/batch
 */
import { HealthDataProcessor } from '@/lib/enhancedHealthProcessor';
import { writeAudit } from '@/lib/security';
import {
  healthMetricBatchSchema,
  healthMetricSchema,
  type ProcessedHealthData,
} from '@/schemas/health';
import { Hono } from 'hono';
import { listHealthData, saveHealthData } from '../records';
import {
  deriveRateLimitKey,
  getVerifiedAuthSub,
  log,
  rateLimitDO,
} from '../helpers';
import type { Env } from '../types';

/** How many earlier readings of a type a new one is compared with. */
const HISTORY = 30;

const route = new Hono<{ Bindings: Env }>();

// ---------------------------------------------------------------------------
// Process raw health metrics with analytics
// ---------------------------------------------------------------------------

route.post('/api/health-data/process', async (c) => {
  const rlKey = await deriveRateLimitKey(c);
  if (!(await rateLimitDO(c, `hd-process:${rlKey}`, 60)))
    return c.json({ error: 'rate_limited' }, 429);
  let body: unknown;
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: 'invalid_json' }, 400);
  }
  const parsed = healthMetricSchema.safeParse(body);
  if (!parsed.success) {
    return c.json(
      { error: 'validation_error', details: parsed.error.flatten() },
      400
    );
  }
  const sub = await getVerifiedAuthSub(c);
  if (!sub) return c.json({ error: 'unauthorized' }, 401);
  try {
    const { data: historicalData } = await listHealthData(c.env, sub, {
      type: parsed.data.type,
      limit: HISTORY,
    });
    const processedData = await HealthDataProcessor.processHealthMetric(
      { ...parsed.data, userId: sub },
      historicalData
    );
    await saveHealthData(c.env, sub, [processedData]);
    const corr = c.res.headers.get('X-Correlation-Id') || '';
    await writeAudit(c.env as unknown as Parameters<typeof writeAudit>[0], {
      type: 'health_data_processed',
      actor: 'enhanced_processor',
      resource: 'd1:health',
      meta: {
        type: processedData.type,
        correlationId: corr,
        healthScore: processedData.healthScore,
        fallRisk: processedData.fallRisk,
        hasAlert: !!processedData.alert,
      },
    });
    return c.json(
      {
        ok: true,
        data: processedData,
        analytics: {
          healthScore: processedData.healthScore,
          fallRisk: processedData.fallRisk,
          anomalyScore: processedData.anomalyScore,
          dataQuality: processedData.dataQuality,
          alert: processedData.alert,
        },
      },
      201
    );
  } catch (error) {
    log.error('Health data processing failed', {
      error: (error as Error).message,
      metric: parsed.data.type,
    });
    return c.json({ error: 'processing_failed' }, 500);
  }
});

// Process batch of health metrics
route.post('/api/health-data/batch', async (c) => {
  const rlKey = await deriveRateLimitKey(c);
  if (!(await rateLimitDO(c, `hd-batch:${rlKey}`, 20)))
    return c.json({ error: 'rate_limited' }, 429);
  let body: unknown;
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: 'invalid_json' }, 400);
  }
  const parsed = healthMetricBatchSchema.safeParse(body);
  if (!parsed.success) {
    return c.json(
      { error: 'validation_error', details: parsed.error.flatten() },
      400
    );
  }
  const sub = await getVerifiedAuthSub(c);
  if (!sub) return c.json({ error: 'unauthorized' }, 401);
  try {
    const types = [...new Set(parsed.data.metrics.map(({ type }) => type))];
    const history = new Map(
      await Promise.all(
        types.map(async (type) => {
          const page = await listHealthData(c.env, sub, {
            type,
            limit: HISTORY,
          });
          return [type, page.data] as const;
        })
      )
    );
    const results = await Promise.allSettled(
      parsed.data.metrics.map(async (metric) => {
        return HealthDataProcessor.processHealthMetric(
          { ...metric, userId: sub },
          history.get(metric.type) ?? []
        );
      })
    );
    const batchResults: ProcessedHealthData[] = [];
    const errors: string[] = [];
    for (let i = 0; i < results.length; i++) {
      const r = results[i]!;
      if (r.status === 'fulfilled') {
        batchResults.push(r.value);
      } else {
        errors.push(
          `${parsed.data.metrics[i]!.type}: ${r.reason instanceof Error ? r.reason.message : String(r.reason)}`
        );
      }
    }
    await saveHealthData(c.env, sub, batchResults);
    const corr = c.res.headers.get('X-Correlation-Id') || '';
    await writeAudit(c.env as unknown as Parameters<typeof writeAudit>[0], {
      type: 'health_data_batch_processed',
      actor: 'enhanced_processor',
      resource: 'd1:health',
      meta: {
        correlationId: corr,
        totalMetrics: parsed.data.metrics.length,
        successCount: batchResults.length,
        errorCount: errors.length,
      },
    });
    return c.json(
      {
        ok: true,
        processed: batchResults.length,
        total: parsed.data.metrics.length,
        data: batchResults,
        errors: errors.length > 0 ? errors : undefined,
      },
      201
    );
  } catch (error) {
    log.error('Batch processing failed', {
      error: (error as Error).message,
      batchSize: parsed.data.metrics.length,
    });
    return c.json({ error: 'batch_processing_failed' }, 500);
  }
});

export { route as batchRoutes };
