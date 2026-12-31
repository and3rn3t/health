import { globSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/**
 * VitalSense does not detect falls and alerts nobody. Somebody who reads that it does could rely
 * on help that never comes. When one of these is really built and tested, change this list with it.
 */
const CLAIMS = [
  /24\/7 monitoring/i,
  /automatic (fall detection|emergency|alerts)/i,
  /emergency alerts/i,
  /emergency (fall|safety|detection)/i,
  /safety monitoring/i,
  /fall risk (monitor|detection)/i,
  /alerts? to (emergency contacts|caregivers|family)/i,
  /(with|and) caregiver alerts/i,
];

const PUBLIC_TEXT = [
  'index.html',
  'public/manifest.json',
  'README.md',
  'docs/README.md',
  'src/lib/branding.ts',
  'src/worker/routes/auth.ts',
  ...globSync('src/{components,routes}/**/*.tsx').filter(
    (file) => !file.includes('__tests__')
  ),
];

describe('safety features that do not exist', () => {
  it('are promised nowhere', () => {
    const found = PUBLIC_TEXT.flatMap((file) =>
      readFileSync(file, 'utf8')
        .split('\n')
        .filter((line) => !/^\s*(\/\/|\/?\*)/.test(line))
        .filter((line) => CLAIMS.some((claim) => claim.test(line)))
        .map((line) => `${file}: ${line.trim()}`)
    );
    expect(found).toEqual([]);
  });

  it('would be noticed', () => {
    const old = [
      '24/7 Monitoring Enabled',
      'AI-powered fall detection with automatic emergency alerts',
      'Send alerts to emergency contacts',
      'Emergency fall detection',
      'Automatic fall detection with caregiver alerts',
    ];
    expect(
      old.filter((text) => !CLAIMS.some((claim) => claim.test(text)))
    ).toEqual([]);
  });
});
