import { ERROR_CODES } from '@lottery/rules-core';
import { describe, expect, it } from 'vitest';
import { flattenKeys } from '../src/i18n/keys';
import en from '../src/i18n/locales/en.json';
import es from '../src/i18n/locales/es.json';

const PLACEHOLDER = /\{\{\s*(\w+)\s*\}\}/g;
const placeholders = (text: string): string[] => [...text.matchAll(PLACEHOLDER)].map((m) => m[1]!).sort();
const lookup = (tree: unknown, key: string): string => key.split('.').reduce<unknown>((node, part) => (node as Record<string, unknown>)[part], tree) as string;

describe('error code translations (item 6)', () => {
  it.each([
    ['es', es],
    ['en', en],
  ])('every rules-core error code has errors.<CODE> in %s.json', (_name, tree) => {
    const keys = new Set(flattenKeys(tree));
    const missing = ERROR_CODES.filter((code) => !keys.has(`errors.${code}`));
    expect(missing).toEqual([]);
  });

  it('no errors.* key exists for a code rules-core does not define', () => {
    const known = new Set<string>(ERROR_CODES);
    const extra = flattenKeys(es).filter((key) => key.startsWith('errors.') && !known.has(key.slice('errors.'.length)));
    expect(extra).toEqual([]);
  });
});

describe('interpolation placeholders', () => {
  it('es and en use the same {{placeholders}} for every key', () => {
    for (const key of flattenKeys(es)) {
      expect(placeholders(lookup(en, key)), key).toEqual(placeholders(lookup(es, key)));
    }
  });
});
