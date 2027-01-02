/**
 * @vitest-environment node
 *
 * Runs the real `public/sw.js` (the script browsers keep between visits)
 * against a stand-in network and cache, because Vite copies that file as it
 * is and no other test loads it.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createContext, runInContext } from 'node:vm';
import { beforeEach, describe, expect, it } from 'vitest';

const ORIGIN = 'https://health.test';
const SW_SOURCE: string = readFileSync(
  resolve(process.cwd(), 'public/sw.js'),
  'utf8'
);

type Site = Record<string, string>;
type Keyed = string | { url: string };
type Handler = (event: unknown) => void;

const keyOf = (request: Keyed): string =>
  new URL(typeof request === 'string' ? request : request.url, ORIGIN).href;

class FakeCache {
  readonly saved = new Map<string, Response>();

  constructor(private readonly load: (request: Keyed) => Promise<Response>) {}

  async match(request: Keyed): Promise<Response | undefined> {
    return this.saved.get(keyOf(request))?.clone();
  }

  async put(request: Keyed, response: Response): Promise<void> {
    this.saved.set(keyOf(request), response);
  }

  async addAll(paths: string[]): Promise<void> {
    for (const path of paths) await this.put(path, await this.load(path));
  }
}

/** One browser. Its saved files survive when the site or sw.js changes. */
class FakeBrowser {
  readonly stores = new Map<string, FakeCache>();
  readonly requested: string[] = [];
  site: Site = {};
  online = true;
  private handlers = new Map<string, Handler>();

  private readonly load = async (request: Keyed): Promise<Response> => {
    const { pathname } = new URL(keyOf(request));
    this.requested.push(pathname);
    if (!this.online) throw new TypeError('Failed to fetch');
    const body = this.site[pathname];
    return new Response(body ?? 'not found', { status: body ? 200 : 404 });
  };

  private readonly caches = {
    open: async (name: string): Promise<FakeCache> => {
      const store = this.stores.get(name) ?? new FakeCache(this.load);
      this.stores.set(name, store);
      return store;
    },
    keys: async (): Promise<string[]> => [...this.stores.keys()],
    delete: async (name: string): Promise<boolean> => this.stores.delete(name),
    match: async (request: Keyed): Promise<Response | undefined> => {
      for (const store of this.stores.values()) {
        const hit = await store.match(request);
        if (hit) return hit;
      }
      return undefined;
    },
  };

  /** Save a file the way the first version of sw.js did. */
  async saveAsOldVersion(path: string, body: string): Promise<void> {
    const store = await this.caches.open('vitalsense-static-v1.0.0');
    await store.put(path, new Response(body));
  }

  async installServiceWorker(): Promise<void> {
    this.handlers = new Map();
    runInContext(
      SW_SOURCE,
      createContext({
        self: {
          addEventListener: (type: string, handler: Handler) =>
            this.handlers.set(type, handler),
          skipWaiting: () => undefined,
          clients: { claim: async () => undefined },
          location: { origin: ORIGIN },
        },
        caches: this.caches,
        fetch: this.load,
        console: { log: () => undefined, error: () => undefined },
        Response,
        URL,
      })
    );
    for (const type of ['install', 'activate']) {
      let work: Promise<unknown> = Promise.resolve();
      this.handlers.get(type)?.({
        waitUntil: (promise: Promise<unknown>) => (work = promise),
      });
      await work;
    }
  }

  private async get(path: string, mode: string): Promise<string> {
    let answer: Promise<Response> | undefined;
    this.handlers.get('fetch')?.({
      request: { url: `${ORIGIN}${path}`, method: 'GET', mode },
      respondWith: (response: Promise<Response>) => (answer = response),
    });
    const body = await (await (answer ?? this.load(path))).text();
    // Let the copy that is saved in the background settle
    await new Promise((done) => setTimeout(done, 0));
    return body;
  }

  openPage(path: string): Promise<string> {
    return this.get(path, 'navigate');
  }

  loadFile(path: string): Promise<string> {
    return this.get(path, 'no-cors');
  }

  savedPaths(): string[] {
    return [...this.stores.values()].flatMap((store) =>
      [...store.saved.keys()].map((url) => url.replace(ORIGIN, ''))
    );
  }
}

const siteWithPage = (page: string): Site => ({
  '/': page,
  '/gait-analysis': page,
  '/callback': page,
  '/manifest.json': '{}',
  '/favicon.svg': '<svg/>',
  '/app-config.js': `config for ${page}`,
  '/js/index-AAAAAAAA.js': 'script A',
});

describe('service worker', () => {
  let browser: FakeBrowser;

  beforeEach(async () => {
    browser = new FakeBrowser();
    browser.site = siteWithPage('old page');
  });

  it.each(['/', '/gait-analysis'])(
    'shows the new %s after the site is updated',
    async (path) => {
      await browser.installServiceWorker();
      expect(await browser.openPage(path)).toBe('old page');

      browser.site = siteWithPage('new page');

      expect(await browser.openPage(path)).toBe('new page');
    }
  );

  it('loads the new settings file after the site is updated', async () => {
    await browser.installServiceWorker();
    await browser.loadFile('/app-config.js');

    browser.site = siteWithPage('new page');

    expect(await browser.loadFile('/app-config.js')).toBe(
      'config for new page'
    );
  });

  it('deletes what the first version saved, and nothing else', async () => {
    await browser.saveAsOldVersion('/', 'page from months ago');
    browser.stores.set(
      'another-app',
      new FakeCache(async () => new Response())
    );

    await browser.installServiceWorker();
    browser.online = false;

    expect([...browser.stores.keys()]).not.toContain(
      'vitalsense-static-v1.0.0'
    );
    expect([...browser.stores.keys()]).toContain('another-app');
    expect(await browser.openPage('/')).toBe('old page');
  });

  it('opens the last saved page with no connection', async () => {
    await browser.installServiceWorker();
    await browser.openPage('/gait-analysis');
    browser.online = false;

    expect(await browser.openPage('/gait-analysis')).toBe('old page');
  });

  it('opens the start page for a page never visited, with no connection', async () => {
    await browser.installServiceWorker();
    browser.online = false;

    expect(await browser.openPage('/settings')).toBe('old page');
  });

  it('says so when there is no connection and nothing is saved', async () => {
    await browser.installServiceWorker();
    browser.stores.clear();
    browser.online = false;

    expect(await browser.openPage('/')).toBe('Offline');
  });

  it('asks for a built file once, because its name changes with its content', async () => {
    await browser.installServiceWorker();

    await browser.loadFile('/js/index-AAAAAAAA.js');
    browser.online = false;

    expect(await browser.loadFile('/js/index-AAAAAAAA.js')).toBe('script A');
    expect(
      browser.requested.filter((path) => path.startsWith('/js/'))
    ).toHaveLength(1);
  });

  it('does not save an address that carries a sign-in code', async () => {
    await browser.installServiceWorker();

    await browser.openPage('/callback?code=abc&state=def');

    expect(browser.savedPaths().join()).not.toContain('code=');
  });
});
