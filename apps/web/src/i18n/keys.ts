/**
 * Translation-key comparison used by the i18n test and `pnpm i18n:check`
 * (invariant 8: es.json and en.json have exactly the same keys).
 */

export interface KeyDiff {
  /** Keys present in the first file only. */
  readonly onlyInFirst: readonly string[];
  /** Keys present in the second file only. */
  readonly onlyInSecond: readonly string[];
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Flattens nested translation JSON into dotted leaf keys. Every leaf must be a string. */
export function flattenKeys(tree: unknown, prefix = ''): string[] {
  if (!isPlainObject(tree)) {
    throw new TypeError(`Translation node "${prefix || '<root>'}" must be an object`);
  }
  const keys: string[] = [];
  for (const [name, value] of Object.entries(tree)) {
    const key = prefix ? `${prefix}.${name}` : name;
    if (typeof value === 'string') {
      keys.push(key);
    } else if (isPlainObject(value)) {
      keys.push(...flattenKeys(value, key));
    } else {
      throw new TypeError(`Translation "${key}" must be a string or an object`);
    }
  }
  return keys.sort();
}

export function compareKeys(first: unknown, second: unknown): KeyDiff {
  const a = new Set(flattenKeys(first));
  const b = new Set(flattenKeys(second));
  return {
    onlyInFirst: [...a].filter((key) => !b.has(key)).sort(),
    onlyInSecond: [...b].filter((key) => !a.has(key)).sort(),
  };
}
