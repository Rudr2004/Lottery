import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { RULES_CORE_PACKAGE } from '../src/index';

interface PackageJson {
  name: string;
  dependencies?: Record<string, string>;
  peerDependencies?: Record<string, string>;
  optionalDependencies?: Record<string, string>;
}

const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as PackageJson;

describe('rules-core purity', () => {
  it('exports its public entry point', () => {
    expect(RULES_CORE_PACKAGE).toBe(pkg.name);
  });

  it('has zero runtime dependencies', () => {
    expect(pkg.dependencies ?? {}).toEqual({});
    expect(pkg.peerDependencies ?? {}).toEqual({});
    expect(pkg.optionalDependencies ?? {}).toEqual({});
  });
});
