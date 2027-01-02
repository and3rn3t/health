import { bindings, defineConfig, exports, triggers } from 'cf/config';

/**
 * The Worker's settings, for `cf` (Cloudflare's command line tool). This is the single source of
 * truth for every deployment. `--mode` picks the environment:
 *
 *   development   local only: `pnpm cf:dev`, Docker and the end-to-end tests
 *   preview       health-app-preview, one shared copy that pull requests deploy to
 *   production    health-app-prod, at health.andernet.dev
 *
 * Do NOT put secrets here. They are set on each Worker, and a deploy keeps them. See
 * docs/security/SECRET_MANAGEMENT.md.
 */

const text = (values: Record<string, string>) =>
  Object.fromEntries(
    Object.entries(values).map(([name, value]) => [name, bindings.text(value)])
  );

/**
 * Health records. `cf dev` uses the id only to name a local copy: it never opens this database.
 * The preview has no records at all.
 */
const HEALTH_DB_ID = '5594774f-930b-4451-bb5a-c7caa23b3917';

/** The same in every environment. */
const SHARED = {
  EMERGENCY_RESPONSE_DELAY: '30',
  AUTH0_DOMAIN: 'dev-qjdpc81dzr7xrnlu.us.auth0.com',
  // Identifies the app and is sent to every browser, so it is no secret
  AUTH0_CLIENT_ID: 'YyCHkHZ11713YG7QsB518lHrCFE3bW1s', // gitleaks:allow
};

const DEVELOPMENT = {
  ...SHARED,
  ENVIRONMENT: 'development',
  ALLOWED_ORIGINS:
    'http://localhost:5173,http://127.0.0.1:5173,http://localhost:5000,http://127.0.0.1:5000',
  BASE_URL: 'http://localhost:8789',
  API_BASE_URL: 'http://localhost:8789/api',
  WEBSOCKET_URL:
    'wss://vitalsense-websocket-advanced-dev.andernet.workers.dev/ws',
  FILES_BASE_URL: 'http://localhost:8789/files',
  LOG_LEVEL: 'debug',
  // Category-specific logging sample rates, heavily reduced to prevent rate limiting
  LOG_SAMPLE_RATE: '0.01',
  LOG_WS_SAMPLE_RATE: '0.01', // 1% of WS telemetry
  LOG_CLIENT_ERROR_SAMPLE_RATE: '0.1', // 10% of client errors
  FALL_DETECTION_THRESHOLD: '0.75',
  MAX_FILE_SIZE: '100MB',
  SESSION_TIMEOUT: '24h',
};

const PREVIEW = {
  ...SHARED,
  ENVIRONMENT: 'preview',
  ALLOWED_ORIGINS: '*',
  LOG_LEVEL: 'debug',
  LOG_SAMPLE_RATE: '0.5',
  FALL_DETECTION_THRESHOLD: '0.75',
  MAX_FILE_SIZE: '100MB',
  SESSION_TIMEOUT: '24h',
};

const PRODUCTION = {
  ...SHARED,
  ENVIRONMENT: 'production',
  ALLOWED_ORIGINS: 'https://health.andernet.dev',
  BASE_URL: 'https://health.andernet.dev',
  API_BASE_URL: 'https://health.andernet.dev/api',
  WEBSOCKET_URL: 'wss://ws.health.andernet.dev/ws',
  FILES_BASE_URL: 'https://health.andernet.dev/files',
  LOG_LEVEL: 'info',
  LOG_SAMPLE_RATE: '0.1',
  LOG_WS_SAMPLE_RATE: '0.2', // 20% of WS telemetry
  LOG_CLIENT_ERROR_SAMPLE_RATE: '0.5', // 50% of client errors
  FALL_DETECTION_THRESHOLD: '0.85',
  MAX_FILE_SIZE: '500MB',
  SESSION_TIMEOUT: '12h',
  ENABLE_ANALYTICS: 'true',
  ENABLE_SECURITY_LOGGING: 'true',
  ENABLE_PERFORMANCE_MONITORING: 'true',
};

/** What every environment has. */
const worker = (name: string) => ({
  name,
  compatibilityDate: '2026-04-05',
  compatibilityFlags: ['nodejs_compat'],
  // Built by `pnpm build:worker` from src/worker.ts
  entrypoint: '../dist-worker/index.js',
  previewUrls: false,
  // Disabled to prevent Cloudflare Insights beacon injection
  observability: { enabled: false },
  // The Durable Objects this Worker defines, all SQLite-backed. Never remove one here without
  // reading Cloudflare's guide: it can delete what the object stored.
  exports: {
    HealthWebSocket: exports.durableObject({ storage: 'sqlite' }),
    VitalSenseWebSocketDO: exports.durableObject({ storage: 'sqlite' }),
    RateLimiter: exports.durableObject({ storage: 'sqlite' }),
  },
});

/** The bindings every environment has: the React app's files, and the live-update object. */
const common = (name: string) => ({
  ASSETS: bindings.assets(),
  HEALTH_WEBSOCKET: bindings.durableObject({
    worker: name,
    exportName: 'HealthWebSocket',
  }),
});

export default defineConfig(({ mode }) => {
  switch (mode) {
    case 'development': {
      const name = 'health-app-dev';
      return {
        worker: {
          ...worker(name),
          workersDev: true,
          env: {
            ...common(name),
            ...text(DEVELOPMENT),
            HEALTH_DB: bindings.d1({
              id: HEALTH_DB_ID,
              name: 'health-records',
            }),
            // Each is optional: only the names listed here are read from .dev.vars
            DEVICE_JWT_SECRET: bindings.secret(),
            ENC_KEY: bindings.secret(),
            API_ISS: bindings.secret(),
            API_AUD: bindings.secret(),
            API_JWKS_URL: bindings.secret(),
            SENTRY_DSN: bindings.secret(),
          },
        },
      };
    }

    case 'preview': {
      const name = 'health-app-preview';
      return {
        worker: {
          ...worker(name),
          workersDev: true,
          env: { ...common(name), ...text(PREVIEW) },
        },
      };
    }

    case 'production': {
      const name = 'health-app-prod';
      return {
        worker: {
          ...worker(name),
          workersDev: false,
          placement: { mode: 'smart' },
          triggers: [
            triggers.fetch({
              pattern: 'health.andernet.dev/*',
              zone: 'andernet.dev',
            }),
            // Deletes records that are past their time
            triggers.scheduled({ schedule: '17 8 * * *' }),
          ],
          env: {
            ...common(name),
            ...text(PRODUCTION),
            HEALTH_DB: bindings.d1({
              id: HEALTH_DB_ID,
              name: 'health-records',
            }),
            RATE_LIMITER: bindings.durableObject({
              worker: name,
              exportName: 'RateLimiter',
            }),
            // Health, security event and performance metrics
            HEALTH_ANALYTICS: bindings.analyticsEngineDataset({}),
            SECURITY_ANALYTICS: bindings.analyticsEngineDataset({}),
            PERFORMANCE_ANALYTICS: bindings.analyticsEngineDataset({}),
            HEALTH_KV: bindings.kv({ id: 'c3501957dd2540ccb6f624a78df59936' }),
            SESSION_KV: bindings.kv({ id: '92783e42b1f54805be49a882bc0ef525' }),
            CACHE_KV: bindings.kv({ id: '327f94aec89b473db9a4d90baa9a2923' }),
            HEALTH_FILES: bindings.r2({ name: 'vitalsense-health-files' }),
            // Audit log: writeAudit in src/lib/security.ts
            AUDIT_LOGS: bindings.r2({ name: 'vitalsense-audit-logs' }),
          },
        },
      };
    }

    default:
      throw new Error(
        `Unknown mode "${mode}": use development, preview or production`
      );
  }
});
