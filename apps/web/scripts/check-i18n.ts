// CI check for invariant 8: es.json and en.json have exactly the same keys.
import { readFileSync } from 'node:fs';
import { compareKeys } from '../src/i18n/keys';

function load(name: string): unknown {
  return JSON.parse(readFileSync(new URL(`../src/i18n/locales/${name}.json`, import.meta.url), 'utf8'));
}

const diff = compareKeys(load('es'), load('en'));

if (diff.onlyInFirst.length === 0 && diff.onlyInSecond.length === 0) {
  console.log('i18n: es.json and en.json have identical keys.');
} else {
  for (const key of diff.onlyInFirst) console.error(`i18n: missing in en.json: ${key}`);
  for (const key of diff.onlyInSecond) console.error(`i18n: missing in es.json: ${key}`);
  process.exitCode = 1;
}
