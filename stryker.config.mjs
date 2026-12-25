/** @type {import('@stryker-mutator/api/core').PartialStrykerOptions} */
export default {
  mutate: [
    'src/lib/**/*.ts',
    'src/schemas/**/*.ts',
    'src/hooks/**/*.ts',
    '!src/**/*.test.{ts,tsx}',
    '!src/**/*.d.ts',
  ],
  // pnpm does not hoist the runner next to Stryker core, so the default
  // '@stryker-mutator/*' plugin glob cannot find it. Load it by name instead.
  plugins: ['@stryker-mutator/vitest-runner'],
  testRunner: 'vitest',
  vitest: {
    configFile: 'vitest.config.ts',
  },
  reporters: ['html', 'clear-text', 'progress'],
  htmlReporter: {
    fileName: 'mutation-report/index.html',
  },
  thresholds: {
    high: 80,
    low: 60,
    // The first full run scored 33. Raise this as the tests improve.
    break: 30,
  },
  // GitHub runners for public repos have 4 cores
  concurrency: process.env.CI ? 4 : 2,
  timeoutMS: 30_000,
  incremental: true,
  incrementalFile: '.stryker-incremental.json',
  ignoreStatic: true,
};
