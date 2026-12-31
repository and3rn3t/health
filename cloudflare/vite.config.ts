import { cloudflare } from '@cloudflare/vite-plugin';
import compression from 'compression';
import { execFile } from 'node:child_process';
import { resolve } from 'node:path';
import { defineConfig, type Plugin } from 'vite';

const root = resolve(import.meta.dirname, '..');

/** `pnpm cf:dev`: rebuild the Worker when its source changes. The new file reloads by itself. */
function rebuildWorker(): Plugin {
  let timer: NodeJS.Timeout | undefined;
  return {
    name: 'rebuild-worker',
    apply: 'serve',
    configureServer(server) {
      const src = resolve(root, 'src');
      server.watcher.add(src);
      server.watcher.on('change', (file) => {
        if (!file.startsWith(src) || !file.endsWith('.ts')) return;
        clearTimeout(timer);
        timer = setTimeout(() => {
          execFile(
            'pnpm',
            ['build:worker'],
            { cwd: root },
            (error, _out, err) => {
              if (error)
                server.config.logger.error(`Worker build failed\n${err}`);
            }
          );
        }, 200);
      });
    },
  };
}

/** Cloudflare compresses what it sends, and `cf dev` does not. The slow-network test needs it. */
function compressResponses(): Plugin {
  return {
    name: 'compress-responses',
    configureServer(server) {
      server.middlewares.use(compression());
    },
  };
}

/**
 * How `cf` packs and runs the Worker. This folder is its own package so that `cf` uses this file
 * and not ../vite.config.ts, which builds the React app.
 */
export default defineConfig({
  plugins: [compressResponses(), cloudflare(), rebuildWorker()],
  // The app is already built (`pnpm build`): its files are copied as they are
  publicDir: '../dist',
  // .dev.vars stays in the repository's root
  envDir: '..',
  // The made-up host the Worker asks for the app's page at (src/worker/assets.ts)
  server: { allowedHosts: ['assets.local'] },
});
