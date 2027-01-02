import { tanstackRouter } from '@tanstack/router-plugin/vite';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react-swc';
import { resolve } from 'node:path';
import { defineConfig } from 'vite';

const projectRoot = process.env.PROJECT_ROOT || import.meta.dirname;
const isDev =
  process.env.NODE_ENV !== 'production' &&
  process.env.BUILD !== 'production' &&
  process.env.CI !== 'true';
const analyzeBundle = process.env.ANALYZE === 'true';

export default defineConfig({
  define: {
    __APP_VERSION__: JSON.stringify(
      process.env.npm_package_version || '0.0.0-dev'
    ),
    // Disable RUM in dev to avoid 404s for /api/_perf_ingest
    __RUM_SAMPLE_RATE__: JSON.stringify(
      process.env.RUM_SAMPLE_RATE || (isDev ? '0' : '1')
    ),
  },
  plugins: [
    // TanStack Router must be before React plugin for file-based routing
    tanstackRouter({
      target: 'react',
      autoCodeSplitting: true,
    }),
    tailwindcss(),
    react(),
    // Bundle analysis: ANALYZE=true pnpm build → opens treemap
    ...(analyzeBundle
      ? [
          import('rollup-plugin-visualizer').then((m) =>
            m.visualizer({
              open: true,
              filename: 'dist/bundle-stats.html',
              gzipSize: true,
              brotliSize: true,
              template: 'treemap',
            })
          ),
        ]
      : []),
  ],
  esbuild: {
    drop: process.env.CI === 'true' ? ['console', 'debugger'] : [],
    legalComments: 'none',
  },
  resolve: {
    alias: {
      '@': resolve(projectRoot, 'src'),
    },
  },
  build: {
    cssMinify: 'esbuild',
    outDir: 'dist',
    // Disable source maps in CI/production to reduce bundle size
    sourcemap: process.env.CI !== 'true',
    // Aggressive bundle size optimizations for CI compliance
    rollupOptions: {
      output: {
        // Splits large libraries from the app, so that a browser can load them side by side
        codeSplitting: {
          groups: [
            // React is in every page. In its own file it also stays cached when the app changes.
            {
              name: 'framework',
              test: /node_modules\/(react|react-dom|scheduler)\//,
              priority: 1,
            },
            {
              name: (id: string) => {
                if (id.includes('node_modules')) {
                  // React ecosystem — 2 chunks
                  if (id.includes('react-dom')) return 'react-dom';
                  if (id.includes('react')) return 'react';

                  // UI primitives — 1 chunk
                  if (id.includes('@radix-ui')) return 'radix-ui';

                  // Data & state
                  if (id.includes('@tanstack/react-query')) return 'react-query';
                  if (id.includes('@tanstack/react-router')) return 'react-router';

                  // Charts (large, lazy-loaded)
                  if (id.includes('recharts')) return 'recharts';

                  // Icons
                  if (id.includes('lucide-react')) return 'lucide-icons';

                  // Utilities
                  if (id.includes('date-fns')) return 'date-utils';
                  if (id.includes('zod')) return 'validation';

                  return 'vendor';
                }

                // Feature chunks — align with React.lazy boundaries in App.tsx
                if (id.includes('fall') || id.includes('Fall')) return 'health-fall';
                if (id.includes('analytics') || id.includes('Analytics')) return 'analytics';
                if (id.includes('LandingPage') || id.includes('landing')) return 'landing';
                if (id.includes('SettingsPanel') || id.includes('settings')) return 'settings';
                if (id.includes('ml') || id.includes('/ml/')) return 'ml';
              },
            },
          ],
        },

        // Optimize chunk file names for caching
        chunkFileNames: 'js/[name]-[hash].js',

        // Optimize entry file names
        entryFileNames: 'js/[name]-[hash].js',

        // More aggressive minification in CI
        ...(process.env.CI === 'true' && {
          compact: true,
          generatedCode: {
            preset: 'es2015',
            constBindings: true,
          },
        }),
        assetFileNames: (assetInfo) => {
          const name = assetInfo.name || 'asset';
          if (/\.(css)$/.test(name)) {
            return 'css/[name]-[hash].[ext]';
          }
          if (/\.(png|jpe?g|svg|gif|tiff|bmp|ico)$/i.test(name)) {
            return 'img/[name]-[hash].[ext]';
          }
          return 'assets/[name]-[hash].[ext]';
        },
      },
    },

    // Additional aggressive optimizations
    chunkSizeWarningLimit: 100, // Further reduced to enforce smaller chunks (was 150)
    minify: 'esbuild',
    target: 'es2022',

    // Inline small assets (< 4KB) as data URIs to reduce HTTP requests
    assetsInlineLimit: 4096,

    // Compression and optimization
    cssCodeSplit: true,

    // Report compressed sizes to help with optimization
    reportCompressedSize: true,


  },
});
