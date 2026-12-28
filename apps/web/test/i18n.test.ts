import { describe, expect, it } from 'vitest';
import { compareKeys, flattenKeys } from '../src/i18n/keys';
import en from '../src/i18n/locales/en.json';
import es from '../src/i18n/locales/es.json';

describe('translations (invariant 8)', () => {
  it('es.json and en.json have exactly the same keys', () => {
    expect(compareKeys(es, en)).toEqual({ onlyInFirst: [], onlyInSecond: [] });
  });

  it('has no empty translations', () => {
    for (const tree of [es, en]) {
      for (const key of flattenKeys(tree)) {
        const value = key.split('.').reduce<unknown>((node, part) => (node as Record<string, unknown>)[part], tree);
        expect(value, key).not.toBe('');
      }
    }
  });
});

describe('compareKeys', () => {
  it('reports keys missing on either side, including nesting mismatches', () => {
    const diff = compareKeys({ a: 'x', b: { c: 'y' }, d: 'z' }, { a: 'x', b: 'y', e: 'w' });
    expect(diff).toEqual({ onlyInFirst: ['b.c', 'd'], onlyInSecond: ['b', 'e'] });
  });

  it('rejects non-string leaves', () => {
    expect(() => flattenKeys({ a: 1 })).toThrow(TypeError);
    expect(() => flattenKeys({ a: ['x'] })).toThrow(TypeError);
  });
});
