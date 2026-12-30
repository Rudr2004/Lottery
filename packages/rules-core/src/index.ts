/**
 * Public API of @lottery/rules-core.
 *
 * Every business rule lives in this package as a pure function: no I/O, no clock, no randomness,
 * no runtime dependencies. The API and the web app call these functions and never re-implement a
 * rule. See docs/RULES.md for the rule each function implements and the tests that check it.
 */
export const RULES_CORE_PACKAGE = '@lottery/rules-core';

export * from './bets';
export * from './cancellation';
export * from './errors';
export * from './exposure';
export * from './lifecycle';
export * from './limits';
export * from './money';
export * from './payment';
export * from './prizes';
export * from './report';
export * from './result';
export * from './settings';
