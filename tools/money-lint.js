// @ts-check
/**
 * Lint guard for item 4: money never passes through `Number`. Money is bigint centavos in the API
 * and a string of centavos in JSON; converting it with Number()/parseInt/parseFloat or unary `+`
 * silently loses precision above 2^53 and invites floating point. Use BigInt() instead.
 *
 * The rule matches by name (stake, amount, prize, consumed, limit, total, sales, payout, centavos,
 * pesos, available, balance). A genuine non-money use can be allowed with an eslint-disable
 * comment that says why.
 */
const MONEY_NAME = '/(stake|amount|prize|consumed|limit|total|sales|payout|centavo|peso|available|balance)/i';
const MESSAGE = 'Money must never pass through Number/parseInt/parseFloat/unary +: use BigInt (bigint centavos).';

/** Entries for `no-restricted-syntax`. */
export const moneyNumberSelectors = [
  `CallExpression[callee.name=/^(Number|parseInt|parseFloat)$/] Identifier[name=${MONEY_NAME}]`,
  `CallExpression[callee.object.name='Number'][callee.property.name=/^(parseInt|parseFloat)$/] Identifier[name=${MONEY_NAME}]`,
  `UnaryExpression[operator='+'] Identifier[name=${MONEY_NAME}]`,
].map((selector) => ({ selector, message: MESSAGE }));
