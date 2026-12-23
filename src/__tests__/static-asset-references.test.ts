/**
 * Every image the page, the manifest and the service worker name must be a
 * file the build ships. Vite copies `public/` into `dist/` unchanged, so a
 * path that is not in `public/` is not served.
 */
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const PROJECT_ROOT: string = process.cwd();
const PUBLIC_DIR: string = resolve(PROJECT_ROOT, 'public');
const SOURCES: readonly string[] = [
  'index.html',
  'public/manifest.json',
  'public/sw.js',
];
const QUOTED_IMAGE_PATH: RegExp =
  /["'](?:https:\/\/health\.andernet\.dev)?(\/[\w./-]+\.(?:png|svg|ico|jpe?g|webp|gif))["']/g;
const PNG_SIGNATURE: Buffer = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
]);
const SIZE_IN_NAME: RegExp = /-(\d+)x(\d+)\.png$/;

function imagePathsNamedIn(source: string): string[] {
  const text: string = readFileSync(resolve(PROJECT_ROOT, source), 'utf8');
  const paths: string[] = [...text.matchAll(QUOTED_IMAGE_PATH)].flatMap(
    (match: RegExpMatchArray): string[] => (match[1] ? [match[1]] : [])
  );
  return [...new Set(paths)];
}

function publicFile(servedPath: string): string {
  return resolve(PUBLIC_DIR, `.${servedPath}`);
}

const NAMED_PNG_PATHS: string[] = [
  ...new Set(SOURCES.flatMap(imagePathsNamedIn)),
].filter((servedPath: string): boolean => servedPath.endsWith('.png'));

describe('static asset references', () => {
  it.each(SOURCES)('%s names only images that are in public/', (source) => {
    const named: string[] = imagePathsNamedIn(source);
    const missing: string[] = named.filter(
      (servedPath: string): boolean => !existsSync(publicFile(servedPath))
    );

    expect(named.length).toBeGreaterThan(0);
    expect(missing).toEqual([]);
  });

  it('names at least one PNG, for clients that do not draw SVG', () => {
    expect(NAMED_PNG_PATHS.length).toBeGreaterThan(0);
  });

  it.each(NAMED_PNG_PATHS)(
    '%s is a PNG of the size in its name',
    (servedPath) => {
      const bytes: Buffer = readFileSync(publicFile(servedPath));
      expect(bytes.subarray(0, 8).equals(PNG_SIGNATURE)).toBe(true);

      const size: RegExpMatchArray | null = servedPath.match(SIZE_IN_NAME);
      if (!size) return;
      // IHDR is the first chunk: width and height are big-endian at 16 and 20.
      expect(bytes.readUInt32BE(16)).toBe(Number(size[1]));
      expect(bytes.readUInt32BE(20)).toBe(Number(size[2]));
    }
  );
});
