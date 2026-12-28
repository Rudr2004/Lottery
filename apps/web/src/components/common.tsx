import { formatBetNumbers } from '@lottery/rules-core';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { serverNow } from '../api/client';
import type { BetType, DrawStatus } from '../api/types';
import { describeError } from '../lib/errors';
import { formatMoney } from '../lib/money';
import { ballTone } from '../lib/numbers';
import { formatCountdown, formatDateTime } from '../lib/time';
import { TicketArt } from './TicketArt';

/** An API refusal as a sentence in the user's language. */
export function ErrorBox({ error }: { error: unknown }) {
  const { t, i18n } = useTranslation();
  if (error === undefined || error === null) return null;
  return (
    <p role="alert" className="error">
      {describeError(t, error, i18n.language).message}
    </p>
  );
}

export function Notice({ children }: { children: ReactNode }) {
  return (
    <p role="status" className="notice">
      {children}
    </p>
  );
}

export function Money({ value }: { value: string | bigint }) {
  return <span className="money">{formatMoney(value)}</span>;
}

export function DateTime({ iso }: { iso: string | null }) {
  const { i18n } = useTranslation();
  if (!iso) return <span>—</span>;
  return <time dateTime={iso}>{formatDateTime(iso, i18n.language)}</time>;
}

export function Status({ status }: { status: DrawStatus }) {
  const { t } = useTranslation();
  return <span className={`status status-${status.toLowerCase()}`}>{t(`status.${status}`)}</span>;
}

export function BetTypeName({ betType }: { betType: BetType }) {
  const { t } = useTranslation();
  return <>{t(`bet.${betType}`)}</>;
}

export function Numbers({ numbers }: { numbers: readonly number[] }) {
  return <span className="numbers">{formatBetNumbers(numbers)}</span>;
}

/**
 * Lottery numbers as balls, the app's one signature element (36 px; 48 px with size "lg"). The text
 * is the same as <Numbers> ("07-12-34"): the dashes stay in the DOM, hidden from view, so copy,
 * screen readers and tests read the usual form.
 */
export function Balls({ numbers, size }: { numbers: readonly number[]; size?: 'lg' }) {
  const parts = formatBetNumbers(numbers).split('-');
  return (
    <span className={`numbers balls${size ? ` balls-${size}` : ''}`}>
      {parts.map((n, i) => (
        <span key={i}>
          {i > 0 && <span className="ball-sep">-</span>}
          <span className="ball" data-tone={ballTone(Number(n))}>
            {n}
          </span>
        </span>
      ))}
    </span>
  );
}

/** Numbers printed on the header's decorative ticket, from three colour families. */
const TICKET_NUMBERS = [7, 27, 45] as const;

/**
 * Decoration for a header with no actions: a lottery ticket that prints up out of a slot, tilts
 * into 3D, gets its numbers stamped one by one and a gold shine. Plays once when the page opens.
 * Hidden from assistive technology.
 */
function HeaderTicket() {
  return (
    <span className="page-ticket" aria-hidden="true">
      <TicketArt numbers={TICKET_NUMBERS} />
    </span>
  );
}

/** The same header on every page: title (and its label) left, the page's primary action right, an optional muted subtitle. */
export function PageHeader({ title, subtitle, actions, label, back }: { title: ReactNode; subtitle?: ReactNode; actions?: ReactNode; label?: ReactNode; back?: ReactNode }) {
  return (
    <header className="page-header">
      <div className="titles">
        {back}
        <div className="title-row">
          <h1>{title}</h1>
          {label}
        </div>
        {subtitle && <p className="subtitle">{subtitle}</p>}
      </div>
      {actions ? <div className="page-actions">{actions}</div> : <HeaderTicket />}
    </header>
  );
}

/** A stable colour family (0–4) for a name, so a lottery, branch or seller keeps its colour everywhere. */
export function nameTone(name: string): number {
  let sum = 0;
  for (const ch of name) sum = (sum * 31 + (ch.codePointAt(0) ?? 0)) % 9973;
  return sum % 5;
}

/** Initials of the first two words ("Lotería Tarde" → "LT") on a small lottery ball; decoration only, hidden from readers. */
export function Monogram({ name }: { name: string }) {
  const initials = name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w.charAt(0).toUpperCase())
    .join('');
  return (
    <span className="monogram ball" data-tone={nameTone(name)} aria-hidden="true">
      {initials}
    </span>
  );
}

/**
 * A summary line shown as tiles. Each part keeps its exact text and the " · " separators stay in
 * the DOM (hidden from view), so the line reads and matches exactly as the plain sentence did.
 */
export function Tiles({ parts, testId }: { parts: { label: ReactNode; value?: ReactNode; tone?: 'ok' | 'warn' }[]; testId: string }) {
  return (
    <p className="tiles" data-testid={testId}>
      {parts.map((p, i) => (
        <span key={i} className="tile-wrap">
          {i > 0 && <span className="tile-sep"> · </span>}
          <span className={`tile${p.tone ? ` tile-${p.tone}` : ''}`}>
            <span className="tile-label">{p.label}</span>
            {p.value !== undefined && (
              <>
                {' '}
                <span className="tile-value">{p.value}</span>
              </>
            )}
          </span>
        </span>
      ))}
    </p>
  );
}

/** A skeleton while data loads; the text is for screen readers and tests. */
export function Loading() {
  const { t } = useTranslation();
  return (
    <div className="loading" aria-busy="true">
      <span className="sr-only">{t('common.loading')}</span>
      <div className="bar" />
      <div className="bar" />
      <div className="bar" />
    </div>
  );
}

/** Sold vs limit as a thin bar: amber from 80 %, red at 100 %. The percentage stays in BigInt (never Number on money). */
export function Progress({ consumed, limit, label }: { consumed: string; limit: string; label?: string }) {
  const l = BigInt(limit);
  const raw = l === 0n ? 0n : (BigInt(consumed) * 100n) / l;
  const percent = raw > 100n ? 100n : raw;
  const level = raw >= 100n ? 'full' : raw >= 80n ? 'warn' : '';
  // Anything sold shows at least a sliver, so a small sale never looks like nothing.
  const width = percent === 0n && BigInt(consumed) > 0n ? '1' : percent.toString();
  return <Bar width={width} level={level} label={label} text={width === percent.toString() ? undefined : '<1'} />;
}

/** The same bar for a percentage the API already computed (limit usage). */
export function ProgressBar({ percent, label }: { percent: number; label?: string }) {
  const clamped = Math.max(0, Math.min(percent, 100));
  return <Bar width={String(clamped)} level={percent >= 100 ? 'full' : percent >= 80 ? 'warn' : ''} label={label} />;
}

function Bar({ width, level, label, text = width }: { width: string; level: '' | 'warn' | 'full'; label?: string; text?: string }) {
  return (
    <span className={`progress ${level}`} role="img" aria-label={label ? `${label}: ${text}%` : `${text}%`}>
      <span style={{ width: `${width}%` }} />
    </span>
  );
}

/** Countdown urgency: amber from 10 minutes, red from 2 minutes. */
export const SOON_MS = 10 * 60_000;
export const URGENT_MS = 2 * 60_000;
export const urgency = (msLeft: number): '' | 'soon' | 'urgent' => (msLeft <= URGENT_MS ? 'urgent' : msLeft <= SOON_MS ? 'soon' : '');

/** Time left until `to` by the server clock, ticking every second; calls `onZero` once when it passes. */
export function Countdown({ to, onZero, onTick }: { to: string; onZero?: () => void; onTick?: (msLeft: number) => void }) {
  const target = new Date(to).getTime();
  const [now, setNow] = useState(serverNow);
  const fired = useRef(false);
  const onZeroRef = useRef(onZero);
  useEffect(() => {
    onZeroRef.current = onZero;
  });
  useEffect(() => {
    const id = setInterval(() => setNow(serverNow()), 1000);
    return () => clearInterval(id);
  }, []);
  const onTickRef = useRef(onTick);
  useEffect(() => {
    onTickRef.current = onTick;
  });
  useEffect(() => {
    onTickRef.current?.(target - now);
    if (now >= target && !fired.current) {
      fired.current = true;
      onZeroRef.current?.();
    }
  }, [now, target]);
  return <span className={`countdown ${urgency(target - now)}`}>{formatCountdown(target - now)}</span>;
}

/** A button that asks for confirmation in place before acting (no browser dialog). */
export function ConfirmButton({
  label,
  question,
  onConfirm,
  disabled,
  className,
}: {
  label: string;
  question: string;
  onConfirm: () => void;
  disabled?: boolean;
  className?: string;
}) {
  const { t } = useTranslation();
  const [asking, setAsking] = useState(false);
  if (!asking) {
    return (
      <button type="button" className={className} onClick={() => setAsking(true)} disabled={disabled}>
        {label}
      </button>
    );
  }
  return (
    <span className="confirm" role="group" aria-label={question}>
      <span>{question}</span>{' '}
      <button
        type="button"
        className="danger"
        onClick={() => {
          setAsking(false);
          onConfirm();
        }}
      >
        {t('common.yes')}
      </button>{' '}
      <button type="button" onClick={() => setAsking(false)}>
        {t('common.no')}
      </button>
    </span>
  );
}
