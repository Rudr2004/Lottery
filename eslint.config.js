// @ts-check
import js from '@eslint/js';
import reactHooks from 'eslint-plugin-react-hooks';
import globals from 'globals';
import tseslint from 'typescript-eslint';
import { moneyNumberSelectors } from './tools/money-lint.js';

export default tseslint.config(
  {
    ignores: ['**/node_modules/**', '**/dist/**', '**/coverage/**', '**/test-results/**', '**/playwright-report/**'],
  },

  js.configs.recommended,
  ...tseslint.configs.recommendedTypeChecked,
  {
    languageOptions: {
      parserOptions: {
        projectService: true,
        tsconfigRootDir: import.meta.dirname,
      },
    },
    rules: {
      eqeqeq: ['error', 'always'],
      // Exhaustive switches matter for bet types and draw states.
      '@typescript-eslint/switch-exhaustiveness-check': 'error',
      '@typescript-eslint/consistent-type-imports': 'error',
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }],
    },
  },

  // Config files and plain JS scripts: lint without type information.
  {
    files: ['**/*.config.{js,ts,mjs}', 'eslint.config.js', 'scripts/**/*.mjs', 'tools/*.js'],
    ...tseslint.configs.disableTypeChecked,
    languageOptions: {
      ...tseslint.configs.disableTypeChecked.languageOptions,
      globals: globals.node,
    },
  },

  // rules-core purity: zero runtime dependencies, no I/O, no clock, no randomness.
  // (Its tsconfig also has no DOM or Node types, so console/fetch/process don't even typecheck.)
  {
    files: ['packages/rules-core/src/**/*.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              regex: '^(?!\\.{1,2}/)',
              message: 'rules-core must have zero runtime dependencies: only relative imports are allowed.',
            },
          ],
        },
      ],
      'no-restricted-globals': [
        'error',
        ...['Date', 'process', 'globalThis', 'fetch', 'setTimeout', 'setInterval', 'queueMicrotask', 'crypto', 'performance', 'require', 'Intl'].map(
          (name) => ({ name, message: `rules-core is pure: '${name}' is not allowed (pass values in as arguments).` }),
        ),
      ],
      'no-restricted-properties': [
        'error',
        { object: 'Math', property: 'random', message: 'rules-core is deterministic: no randomness.' },
        { object: 'Number', property: 'parseFloat', message: 'Money is integer centavos: no floating point parsing.' },
      ],
      'no-restricted-syntax': [
        'error',
        { selector: 'ImportExpression', message: 'rules-core must not load code dynamically.' },
        { selector: "CallExpression[callee.name='parseFloat']", message: 'Money is integer centavos: no floating point parsing.' },
        { selector: "CallExpression[callee.property.name='toFixed']", message: 'Money is integer centavos: no floating point formatting.' },
      ],
    },
  },

  // API and web: money never passes through Number (bigint centavos; strings of centavos in JSON).
  {
    files: ['apps/api/src/**/*.ts', 'apps/api/scripts/**/*.ts', 'apps/web/src/**/*.{ts,tsx}'],
    rules: { 'no-restricted-syntax': ['error', ...moneyNumberSelectors] },
  },

  // HTTP tests read untyped JSON responses (`response.json()` is any) and assert on their exact shape
  // with toEqual/toMatchObject, which is the type check that matters there. Only these files.
  {
    files: ['apps/api/test/api/**/*.ts'],
    rules: {
      '@typescript-eslint/no-unsafe-assignment': 'off',
      '@typescript-eslint/no-unsafe-member-access': 'off',
      '@typescript-eslint/no-unsafe-argument': 'off',
      '@typescript-eslint/no-unsafe-call': 'off',
      '@typescript-eslint/no-unsafe-return': 'off',
    },
  },

  // Web app: React hooks rules and browser globals.
  {
    files: ['apps/web/src/**/*.{ts,tsx}'],
    plugins: { 'react-hooks': reactHooks },
    languageOptions: { globals: globals.browser },
    rules: reactHooks.configs.recommended.rules,
  },
);
