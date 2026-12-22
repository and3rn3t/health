import { describe, expect, it } from 'vitest';

import { toError } from '../toError';

describe('toError', () => {
  it('returns Error instances unchanged', () => {
    const err = new TypeError('boom');
    expect(toError(err)).toBe(err);
  });

  it('wraps strings', () => {
    expect(toError('boom').message).toBe('boom');
  });

  it('serializes plain objects', () => {
    expect(toError({ code: 42 }).message).toBe('{"code":42}');
  });

  it('falls back to String() for values JSON cannot serialize', () => {
    const circular: Record<string, unknown> = {};
    circular.self = circular;
    expect(toError(circular).message).toBe('[object Object]');
  });
});
