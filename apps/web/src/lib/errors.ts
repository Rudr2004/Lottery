import type { ErrorCode } from '@lottery/rules-core';
import type { TFunction } from 'i18next';
import { ApiFailure, NETWORK_FAILURE } from '../api/client';
import { formatMoney } from './money';
import { formatDateTime } from './time';

/**
 * Turns an API refusal into text in the user's language. Every rule message the API can return is
 * shown on screen, never a bare code: money details are formatted from centavo strings
 * ("Disponible: RD$2"), dates in Santo Domingo time, people by name.
 */
export interface ErrorText {
  /** The sentence for the whole request. */
  readonly message: string;
  /** Per ticket line (by lineIndex), for the sale screen: what is wrong with that line. */
  readonly lines: ReadonlyMap<number, string>;
}

const asString = (v: unknown): string => (typeof v === 'string' ? v : '');
const asNumber = (v: unknown): number => (typeof v === 'number' ? v : 0);

/** Interpolation values for errors.<code>, from the error's details. */
function params(details: Record<string, unknown>, language: string): Record<string, string | number> {
  const out: Record<string, string | number> = {};
  if (typeof details.available === 'string') out.available = formatMoney(details.available);
  if (typeof details.consumed === 'string') out.consumed = formatMoney(details.consumed);
  if (typeof details.paidAt === 'string') out.paidAt = formatDateTime(details.paidAt, language);
  if (details.paidBy && typeof details.paidBy === 'object') out.paidBy = asString((details.paidBy as { displayName?: unknown }).displayName);
  if (typeof details.max === 'number') out.max = details.max;
  if (typeof details.retryAfterSeconds === 'number') out.retryAfterSeconds = details.retryAfterSeconds;
  return out;
}

export function codeText(t: TFunction, code: ErrorCode, details: Record<string, unknown> = {}, language = 'es'): string {
  return t(`errors.${code}`, params(details, language));
}

export function describeError(t: TFunction, error: unknown, language: string): ErrorText {
  if (!(error instanceof ApiFailure)) return { message: t('common.unexpectedError'), lines: new Map() };
  if (error.status === NETWORK_FAILURE) return { message: t('common.networkError'), lines: new Map() };

  const { code, ...details } = error.body;
  const lines = new Map<number, string>();

  if (code === 'LIMIT_EXCEEDED' && Array.isArray(details.lines)) {
    for (const line of details.lines as { lineIndex?: unknown; available?: unknown }[]) {
      lines.set(asNumber(line.lineIndex), codeText(t, 'LIMIT_EXCEEDED', { available: line.available }, language));
    }
    const parts = [t('sell.limitRejected')];
    if (typeof details.drawAvailable === 'string') parts.push(codeText(t, 'DRAW_LIMIT_EXCEEDED', { available: details.drawAvailable }, language));
    return { message: parts.join(' '), lines };
  }

  if (Array.isArray(details.lines)) {
    // Invalid lines: each failing line with its own code.
    for (const line of details.lines as { lineIndex?: unknown; code?: unknown }[]) {
      const index = asNumber(line.lineIndex);
      const text = codeText(t, line.code as ErrorCode, {}, language);
      lines.set(index, lines.has(index) ? `${lines.get(index)} ${text}` : text);
    }
    return { message: t('sell.fixLines'), lines };
  }

  return { message: codeText(t, code, details, language), lines };
}
