import { Hono, type Context } from 'hono';
import {
  FALL_RISK_ANALYTICS_VERSION,
  fallRiskConfig,
} from '@/lib/fallRiskConfig';
import { GAIT_ANALYTICS_VERSION, gaitConfig } from '@/lib/gaitConfig';
import { API_TIMING } from '@/lib/motion-tokens';
import { isDevelopment } from '../helpers';
import type { Env } from '../types';

const route = new Hono<{ Bindings: Env }>();

/** ETag derived from the combined analytics config versions. */
const CONFIG_ETAG = `"cfg-${GAIT_ANALYTICS_VERSION}-${FALL_RISK_ANALYTICS_VERSION}"`;

/**
 * Return a cached JSON response with ETag / Cache-Control.
 * Responds 304 if the client already has the latest version.
 */
function cachedJson(c: Context<{ Bindings: Env }>, data: unknown) {
  const ifNoneMatch = c.req.header('If-None-Match');
  if (ifNoneMatch === CONFIG_ETAG) {
    return new Response(null, { status: 304 });
  }
  return c.json(data, 200, {
    ETag: CONFIG_ETAG,
    'Cache-Control': 'public, max-age=300, stale-while-revalidate=60',
  });
}

// Health check
route.get('/health', (c) => {
  return c.json({
    status: 'healthy',
    timestamp: new Date().toISOString(),
    environment: c.env.ENVIRONMENT || 'unknown',
  });
});

// Gait analytics configuration version (read-only)
route.get('/api/gait-config-version', (c) => {
  return cachedJson(c, {
    version: GAIT_ANALYTICS_VERSION,
    config: gaitConfig,
  });
});

// Fall risk analytics configuration version (read-only)
route.get('/api/fall-risk-config-version', (c) => {
  return cachedJson(c, {
    version: FALL_RISK_ANALYTICS_VERSION,
    config: fallRiskConfig,
  });
});

// Combined analytics versions for single round-trip parity checks
route.get('/api/analytics-config-versions', (c) => {
  return cachedJson(c, {
    gait: { version: GAIT_ANALYTICS_VERSION, config: gaitConfig },
    fallRisk: { version: FALL_RISK_ANALYTICS_VERSION, config: fallRiskConfig },
  });
});

// Dynamic config delivery — unified endpoint with KV override support
// iOS and web clients can fetch config on launch and periodically refresh
// without requiring a rebuild. KV overrides enable A/B testing.
route.get('/api/config/:type', async (c) => {
  const type = c.req.param('type');
  const validTypes = ['gait', 'fallRisk'] as const;
  if (!validTypes.includes(type as (typeof validTypes)[number])) {
    return c.json({ error: 'invalid_config_type', valid: validTypes }, 400);
  }

  // Check for KV override first (enables hot-patching without deploys)
  const kv = c.env.HEALTH_KV;
  if (kv && typeof kv.get === 'function') {
    try {
      const override = await kv.get(`config-override:${type}`);
      if (override) {
        const parsed = JSON.parse(override);
        return c.json(
          {
            source: 'override',
            type,
            config: parsed,
            overrideAt: new Date().toISOString(),
          },
          200,
          {
            'Cache-Control': 'public, max-age=60, stale-while-revalidate=30',
          }
        );
      }
    } catch {
      // Fall through to built-in config
    }
  }

  // Built-in config (baked at build time)
  const configs = {
    gait: { version: GAIT_ANALYTICS_VERSION, config: gaitConfig },
    fallRisk: { version: FALL_RISK_ANALYTICS_VERSION, config: fallRiskConfig },
  } as const;

  return cachedJson(c, {
    source: 'built-in',
    type,
    ...configs[type as keyof typeof configs],
  });
});

// Runtime config for SPA: exposes safe public variables
route.get('/app-config.js', (c) => {
  const domain = c.env.AUTH0_DOMAIN || '';
  const clientId = c.env.AUTH0_CLIENT_ID || '';
  const baseUrl = c.env.BASE_URL || new URL(c.req.url).origin;
  const redirectUri = `${baseUrl}/callback`;
  const kvMode = isDevelopment(c.env) ? 'network' : 'local';
  const js = `// Runtime app config (loaded before app bundle)
window.__VITALSENSE_CONFIG__ = ${JSON.stringify({
    environment: c.env.ENVIRONMENT || 'unknown',
    version: '1.0.0',
    auth0: {
      domain,
      clientId,
      redirectUri,
      audience: 'https://vitalsense-health-api',
      scope: 'openid profile email read:health_data write:health_data',
    },
    api: {
      baseUrl: baseUrl,
      timeout: API_TIMING.timeout,
    },
    wsBaseUrl:
      c.env.WEBSOCKET_URL ||
      baseUrl.replace('https://', 'wss://').replace('http://', 'ws://') + '/ws',
    features: {
      enableAuth: !isDevelopment(c.env),
      enableWebSocket: true,
      enableOfflineMode: true,
      enableAnalytics: (c.env.ENVIRONMENT || 'development') === 'production',
    },
  })};

// KV mode hint: 'local' => client-only storage; 'network' => use server endpoint
window.__VITALSENSE_KV_MODE = ${JSON.stringify(kvMode)};

// Compatibility for @github/spark/hooks (expects a global var, not just window prop)
var BASE_KV_SERVICE_URL = ${JSON.stringify(kvMode === 'network' ? '/api' : '')};
// also expose on window for code that reads from window
window.BASE_KV_SERVICE_URL = BASE_KV_SERVICE_URL;
`;
  const dev = (c.env.ENVIRONMENT || 'development') !== 'production';
  const headers = new Headers({
    'content-type': 'application/javascript; charset=utf-8',
  });
  if (dev) {
    headers.set('Cache-Control', 'no-store, must-revalidate');
  }
  return new Response(js, { headers });
});

export { route as configRoutes };
