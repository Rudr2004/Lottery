import { BET_TYPES, DEFAULT_SETTINGS, potentialWinnings, sellLine, validateLine, type BetLine, type BetType, type ErrorCode, type PayoutTable, type PotentialWinnings } from '@lottery/rules-core';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { api, ApiFailure, serverNow } from '../../api/client';
import type { Draw, Payouts, Potential, Ticket } from '../../api/types';
import { Balls, BetTypeName, Countdown, ErrorBox, Loading, Money, Notice, PageHeader, urgency } from '../../components/common';
import { PotentialText } from '../../components/TicketView';
import { codeText, describeError } from '../../lib/errors';
import { formatMoney, moneyUnitLabel, pesosInputToCentavos, sumMoney } from '../../lib/money';
import { navigate } from '../../lib/router';
import { formatDateTime, formatTime, localDate } from '../../lib/time';
import { ballTone, digitsFor, limitNumbersInput, parseNumbers } from '../../lib/numbers';
import { useResource } from '../../lib/use-resource';

interface Line {
  readonly id: number;
  readonly betType: BetType;
  readonly numbers: readonly number[];
  /** Centavo string. */
  readonly stake: string;
  readonly potential: Potential;
  /** Lines belong to the draw they were priced for; another draw never shows them. */
  readonly drawId: string;
}

const BET_BY_COUNT: Record<number, BetType> = { 1: 'SINGLE', 2: 'PAIR', 3: 'TRIPLE' };
/** Quick amount buttons, in pesos. */
const QUICK_AMOUNTS = ['5', '10', '20', '50', '100'] as const;
/** The draw chosen last stays chosen for the next ticket (this browser tab only). */
const DRAW_KEY = 'sell.drawId';

const payoutTable = (p: Payouts): PayoutTable => ({
  single: { first: BigInt(p.single.first), second: BigInt(p.single.second), third: BigInt(p.single.third) },
  pair: { firstSecond: BigInt(p.pair.firstSecond), firstThird: BigInt(p.pair.firstThird), secondThird: BigInt(p.pair.secondThird) },
  triple: { all: BigInt(p.triple.all), twoOfThree: BigInt(p.triple.twoOfThree), twoOfThreeEnabled: p.triple.twoOfThreeEnabled },
});

function toPotential(w: PotentialWinnings): Potential {
  switch (w.betType) {
    case 'SINGLE':
      return { betType: 'SINGLE', first: w.first.toString(), second: w.second.toString(), third: w.third.toString(), max: w.max.toString() };
    case 'PAIR':
      return { betType: 'PAIR', firstSecond: w.firstSecond.toString(), firstThird: w.firstThird.toString(), secondThird: w.secondThird.toString(), max: w.max.toString() };
    case 'TRIPLE':
      return { betType: 'TRIPLE', all: w.all.toString(), twoOfThree: w.twoOfThree === null ? null : w.twoOfThree.toString(), max: w.max.toString() };
  }
}

/**
 * The headline multiplier of each bet type on this draw: quiniela's 1st position, palé's best pair
 * of positions, tripleta's all three. (Quiniela's 2nd/3rd, palé's other pairs and tripleta's two of
 * three pay less; the lines on the ticket still show every prize.)
 */
function topMultiplier(table: PayoutTable, betType: BetType): bigint {
  const max = (...values: bigint[]) => values.reduce((a, b) => (b > a ? b : a));
  switch (betType) {
    case 'SINGLE':
      return table.single.first;
    case 'PAIR':
      return max(table.pair.firstSecond, table.pair.firstThird, table.pair.secondThird);
    case 'TRIPLE':
      return table.triple.all;
  }
}

const multiplierText = (m: bigint) => `×${Number(m).toLocaleString('en-US')}`;

/** A valid line of the bet type with any numbers: the prizes depend only on the type and the stake. */
function sampleLine(betType: BetType, stake: bigint): BetLine {
  switch (betType) {
    case 'SINGLE':
      return { betType, numbers: [1], stake };
    case 'PAIR':
      return { betType, numbers: [1, 2], stake };
    case 'TRIPLE':
      return { betType, numbers: [1, 2, 3], stake };
  }
}

/** Every prize of a play (1st/2nd/3rd, each pair of positions, …): the same rules-core figures as the ticket. */
function playPotential(table: PayoutTable, betType: BetType, stake: bigint): Potential {
  return toPotential(potentialWinnings(sellLine(sampleLine(betType, stake), table), DEFAULT_SETTINGS));
}

/**
 * What a play can win, while the seller types: each bet type's multiplier on this draw side by side
 * (the type the typed numbers make is highlighted), then, once there are numbers and an amount, the
 * estimated earning for that play: amount × the type's multiplier.
 */
function PrizePreview({ payouts, stakeText, typedBet }: { payouts: Payouts; stakeText: string; typedBet: BetType | undefined }) {
  const { t } = useTranslation();
  const entered = pesosInputToCentavos(stakeText);
  const table = payoutTable(payouts);
  const estimate = typedBet && entered !== null && BigInt(entered) > 0n ? { betType: typedBet, stake: entered, multiplier: topMultiplier(table, typedBet) } : null;
  return (
    <section className="prize-preview" aria-label={t('sell.prizesTitle')} data-testid="prize-preview">
      <p className="prize-preview-title">{t('sell.prizeMultipliers')}</p>
      <ul>
        {BET_TYPES.map((betType) => {
          const current = betType === typedBet;
          return (
            <li key={betType} className={current ? 'is-typed' : undefined} aria-current={current ? 'true' : undefined} data-testid={`prize-${betType}`}>
              <span className="prize-type">
                <BetTypeName betType={betType} />
              </span>
              <span className="prize-max">{multiplierText(topMultiplier(table, betType))}</span>
            </li>
          );
        })}
      </ul>
      {estimate ? (
        <p className="prize-estimate" data-testid="prize-estimate" aria-live="polite">
          <span>{t('sell.estimatedEarning')}</span>
          <strong>{formatMoney((BigInt(estimate.stake) * estimate.multiplier).toString())}</strong>
          <small>
            {formatMoney(estimate.stake)} {multiplierText(estimate.multiplier)}
          </small>
          <span className="prize-estimate-all potential" data-testid="prize-estimate-all">
            <PotentialText potential={playPotential(table, estimate.betType, BigInt(estimate.stake))} />
          </span>
        </p>
      ) : (
        <p className="prize-estimate-hint">{t('sell.estimateHint')}</p>
      )}
    </section>
  );
}

/** S1: pick an open draw, build the ticket line by line, sell it. */
export function Sell() {
  const { t, i18n } = useTranslation();
  const draws = useResource(() => api.get<{ draws: Draw[]; upcoming: Draw[]; serverNow: string }>('/api/sell/draws'), 'sell-draws');
  const [selectedId, setSelectedIdState] = useState<string | null>(() => sessionStorage.getItem(DRAW_KEY));
  const setSelectedId = (id: string) => {
    sessionStorage.setItem(DRAW_KEY, id);
    setSelectedIdState(id);
  };
  // Countdown state per draw, for the card colour; draws whose cut-off has passed grey out until the list reloads.
  const [levels, setLevels] = useState<Record<string, string>>({});
  const [expired, setExpired] = useState<ReadonlySet<string>>(new Set());
  const [allLines, setLinesState] = useState<Line[]>([]);
  const [numbersText, setNumbersText] = useState('');
  const [stakeText, setStakeText] = useState('');
  // Codes, not text: messages are translated on render so a language switch updates them (J7).
  const [entryError, setEntryError] = useState<readonly ErrorCode[] | null>(null);
  const [submitError, setSubmitError] = useState<unknown>(undefined);
  const [inFlight, setInFlight] = useState(false);
  const [cutoffNotice, setCutoffNotice] = useState(false);
  const nextId = useRef(1);
  const numbersInput = useRef<HTMLInputElement>(null);
  const stakeInput = useRef<HTMLInputElement>(null);
  // One idempotency key per ticket content: a retry of the same ticket (e.g. after a network
  // error) reuses it, so it can never be sold twice; any change to the lines makes a new key.
  const idempotencyKey = useRef(crypto.randomUUID());

  const openDraws = draws.data?.draws ?? [];
  const upcoming = draws.data?.upcoming ?? [];
  // Opening time: just the time for today, the date too for a later day.
  const opensAt = (iso: string) =>
    localDate(new Date(iso)) === localDate(new Date(serverNow())) ? formatTime(iso, i18n.language) : formatDateTime(iso, i18n.language);
  const selectable = openDraws.filter((d) => !expired.has(d.id));
  const draw = selectable.find((d) => d.id === selectedId) ?? (selectable.length === 1 ? selectable[0] : undefined);
  const lines = allLines.filter((l) => l.drawId === draw?.id);
  // C-11: the same lines on other open lotteries, sold together (one ticket per lottery).
  const [alsoIds, setAlsoIds] = useState<readonly string[]>([]);
  const alsoOptions = selectable.filter((d) => d.id !== draw?.id);
  const also = alsoIds.filter((id) => alsoOptions.some((d) => d.id === id));
  const toggleAlso = (id: string) => {
    setAlsoIds(also.includes(id) ? also.filter((x) => x !== id) : [...also, id]);
    idempotencyKey.current = crypto.randomUUID();
    setSubmitError(undefined);
  };

  const setLines = (next: Line[]) => {
    setLinesState(next);
    idempotencyKey.current = crypto.randomUUID();
    setSubmitError(undefined);
  };

  const addLine = (event: FormEvent) => {
    event.preventDefault();
    if (!draw) return;
    setEntryError(null);
    const numbers = parseNumbers(numbersText);
    const betType = numbers ? BET_BY_COUNT[numbers.length] : undefined;
    if (!numbers || !betType) {
      setEntryError(['INVALID_NUMBER']);
      return;
    }
    const stake = pesosInputToCentavos(stakeText);
    // rules-core decides; the same function the API uses.
    const checked = validateLine({ betType, numbers, stake: stake === null ? 0n : BigInt(stake) }, DEFAULT_SETTINGS);
    if (!checked.ok) {
      setEntryError(checked.error);
      return;
    }
    if (lines.length >= DEFAULT_SETTINGS.maxLinesPerTicket) {
      setEntryError(['TOO_MANY_LINES']);
      return;
    }
    const potential = toPotential(potentialWinnings(sellLine(checked.value, payoutTable(draw.payouts)), DEFAULT_SETTINGS));
    setLines([...lines, { id: nextId.current++, drawId: draw.id, betType, numbers: checked.value.numbers, stake: checked.value.stake.toString(), potential }]);
    setNumbersText('');
    numbersInput.current?.focus();
  };

  const submit = async () => {
    if (!draw || lines.length === 0 || inFlight) return;
    setInFlight(true);
    setSubmitError(undefined);
    try {
      const { ticket } = await api.post<{ ticket: Ticket }>('/api/tickets', {
        drawId: draw.id,
        idempotencyKey: idempotencyKey.current,
        lines: lines.map((l) => ({ betType: l.betType, numbers: l.numbers, stake: l.stake })),
        ...(also.length > 0 ? { alsoDrawIds: also } : {}),
      });
      setLinesState([]);
      setAlsoIds([]);
      idempotencyKey.current = crypto.randomUUID();
      navigate(`/tickets/${ticket.code}?print=1`); // the ticket page opens the print dialog
    } catch (error) {
      setSubmitError(error);
      if (error instanceof ApiFailure && (error.code === 'CUTOFF_PASSED' || error.code === 'DRAW_NOT_OPEN')) draws.reload();
    } finally {
      setInFlight(false);
    }
  };

  const lineErrors = describeError(t, submitError, i18n.language).lines;
  const limitRefusal = submitError instanceof ApiFailure && submitError.code === 'LIMIT_EXCEEDED';

  // F9 or Ctrl+Enter sells the ticket (shown on the button).
  const submitRef = useRef(submit);
  useEffect(() => {
    submitRef.current = submit;
  });
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'F9' || (event.key === 'Enter' && (event.ctrlKey || event.metaKey))) {
        event.preventDefault();
        void submitRef.current();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, []);

  // The bet type the typed numbers imply, shown while typing.
  const typed = parseNumbers(numbersText);
  const typedBet = typed ? BET_BY_COUNT[typed.length] : undefined;
  // The numbers as balls while typing: a number is complete at full length or once a separator follows it.
  const maxDigits = digitsFor(DEFAULT_SETTINGS.numberMax);
  const typedParts = numbersText.split(' ').filter(Boolean);
  const endsWithSeparator = numbersText.endsWith(' ');

  if (draws.loading && !draws.data) return <Loading />;

  return (
    <section className="sell">
      <PageHeader title={t('sell.title')} />
      <ErrorBox error={draws.error} />
      {cutoffNotice && <Notice>{t('sell.cutoffReached')}</Notice>}
      {/* A refusal that removed the draw (cut-off passed, closed early) stays visible after the list reloads. */}
      {!draw && <ErrorBox error={submitError} />}

      <div className="sell-grid">
        <div>
          <fieldset className="draw-picker">
            <legend>{t('sell.chooseDraw')}</legend>
            {openDraws.length === 0 && <p className="muted">{t('sell.noOpenDraws')}</p>}
            {openDraws.map((d) => {
              const gone = expired.has(d.id);
              return (
                <label key={d.id} className={['draw-card', d.id === draw?.id ? 'selected' : '', gone ? 'expired' : levels[d.id] ?? ''].join(' ')}>
                  <input type="radio" name="draw" value={d.id} checked={d.id === draw?.id} disabled={gone} onChange={() => setSelectedId(d.id)} />
                  <span className="lottery">{d.lottery.name}</span>
                  <span className="draw-time">{t('sell.drawAt', { time: formatTime(d.drawAt, i18n.language) })}</span>
                  <span className="sr-only">{t('sell.closesIn')}</span>
                  <Countdown
                    to={d.cutoffAt}
                    onTick={(ms) => {
                      const level = urgency(ms);
                      if ((levels[d.id] ?? '') !== level) setLevels((prev) => ({ ...prev, [d.id]: level }));
                    }}
                    onZero={() => {
                      setExpired((prev) => new Set(prev).add(d.id));
                      setCutoffNotice(true);
                      draws.reload();
                    }}
                  />
                </label>
              );
            })}
          </fieldset>

          {/* Opened by the admin, but their opening time has not come yet: not sellable (D-3) until the countdown ends. */}
          {upcoming.length > 0 && (
            <section className="upcoming" data-testid="upcoming-draws" aria-labelledby="upcoming-title">
              <h2 id="upcoming-title">{t('sell.upcoming')}</h2>
              <ul>
                {upcoming.map((d) => (
                  <li key={d.id} className="upcoming-card">
                    <span className="lottery">{d.lottery.name}</span>
                    <span className="draw-time">{t('sell.opensAt', { time: opensAt(d.openAt) })}</span>
                    <span className="sr-only">{t('sell.opensIn')}</span>
                    {/* A second's grace so the server clock has passed the opening time when the list reloads. */}
                    <Countdown to={d.openAt} onZero={() => setTimeout(() => draws.reload(), 1000)} />
                  </li>
                ))}
              </ul>
            </section>
          )}

          {draw && (
            <div className="card">
              <form className="entry" onSubmit={addLine} aria-label={t('sell.addLine')}>
                <label>
                  <span className="label-row">
                    {t('sell.numbers')}
                    <span id="numbers-hint" className="numbers-hint" data-testid="numbers-hint">
                      {t('sell.numbersHint', { min: DEFAULT_SETTINGS.numberMin, max: DEFAULT_SETTINGS.numberMax })}
                    </span>
                  </span>
                  <input
                    ref={numbersInput}
                    name="numbers"
                    inputMode="numeric"
                    autoComplete="off"
                    placeholder={t('sell.numbersPlaceholder')}
                    aria-describedby="numbers-hint"
                    value={numbersText}
                    onChange={(e) => setNumbersText(limitNumbersInput(e.target.value, 3, digitsFor(DEFAULT_SETTINGS.numberMax)))}
                    autoFocus
                  />
                </label>
                <label>
                  <span className="label-row">{t('sell.stake', { unit: moneyUnitLabel() })}</span>
                  <input ref={stakeInput} name="stake" inputMode="numeric" autoComplete="off" placeholder={moneyUnitLabel()} value={stakeText} onChange={(e) => setStakeText(e.target.value)} />
                </label>
                <button type="submit">{t('sell.addLine')}</button>
                {entryError && (
                  <p role="alert" className="error">
                    {entryError.map((code) => codeText(t, code, { max: DEFAULT_SETTINGS.maxLinesPerTicket })).join(' ')}
                  </p>
                )}
              </form>
              {/* What is being typed, as balls, and the bet type it makes. Decoration: the field holds the value. */}
              <div className="entry-preview">
                <span className="balls balls-lg" aria-hidden="true">
                  {typedParts.length === 0
                    ? [0, 1, 2].map((i) => <span key={i} className="ball pending" />)
                    : typedParts.map((part, i) => {
                        const complete = part.length === maxDigits || i < typedParts.length - 1 || endsWithSeparator;
                        return (
                          <span key={i} className={complete ? 'ball complete' : 'ball pending'} data-tone={complete ? ballTone(Number(part)) : undefined}>
                            {complete ? part.padStart(2, '0') : part}
                          </span>
                        );
                      })}
                </span>
                {typedBet && (
                  <span className="bet-tag" data-testid="typed-bet">
                    <BetTypeName betType={typedBet} />
                  </span>
                )}
              </div>
              <div className="quick" role="group" aria-label={t('sell.quickAmounts')}>
                <span className="quick-label">{t('sell.quickAmounts')}</span>
                {QUICK_AMOUNTS.map((pesos) => (
                  <button
                    key={pesos}
                    type="button"
                    aria-pressed={stakeText === pesos}
                    onClick={() => {
                      setStakeText(pesos);
                      stakeInput.current?.focus();
                    }}
                  >
                    {formatMoney(`${pesos}00`)}
                  </button>
                ))}
              </div>
              <PrizePreview payouts={draw.payouts} stakeText={stakeText} typedBet={typedBet} />
              <p className="hint">{t('sell.entryHint')}</p>
            </div>
          )}
        </div>

        {draw && (
          <aside className="card ticket-panel" aria-label={t('sell.ticketTitle')}>
            <header>
              <h2>{t('sell.ticketTitle')}</h2>
              <span className="muted">{t('sell.lineCount', { count: lines.length })}</span>
            </header>
            {lines.length === 0 ? (
              <p className="ticket-empty">
                <svg className="empty-icon" viewBox="0 0 24 24" aria-hidden="true">
                  <path d="M5 3h14v18l-2.5-1.5L14 21l-2-1.5L10 21l-2.5-1.5L5 21z" />
                  <path d="M9 8h6M9 12h6M9 16h3" />
                </svg>
                <span>{t('sell.emptyHint')}</span>
              </p>
            ) : (
              <ul className="ticket-lines">
                {lines.map((line, index) => {
                  const problem = lineErrors.get(index);
                  const cut = limitRefusal && problem ? problem.indexOf('. ') : -1;
                  return (
                    <li key={line.id} className={problem ? 'ticket-line has-error' : 'ticket-line'} data-testid={`line-${index}`}>
                      <Balls numbers={line.numbers} />
                      <span className="bet-tag">
                        <BetTypeName betType={line.betType} />
                      </span>
                      <span className="stake">
                        <Money value={line.stake} />
                      </span>
                      <button type="button" className="ghost remove" aria-label={t('sell.removeLine')} onClick={() => setLines(lines.filter((l) => l.id !== line.id))}>
                        ✕
                      </button>
                      <span className="potential">
                        <PotentialText potential={line.potential} />
                      </span>
                      {problem && (
                        <div role="alert" className="line-problem">
                          {cut > 0 ? (
                            <>
                              {problem.slice(0, cut + 1)} <strong>{problem.slice(cut + 2)}</strong>
                            </>
                          ) : (
                            problem
                          )}
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
            {lines.length > 0 && alsoOptions.length > 0 && (
              <fieldset className="also-play" data-testid="also-play">
                <legend className="label-row">{t('group.alsoPlay')}</legend>
                <div className="also-play-list">
                  {alsoOptions.map((d) => (
                    <label key={d.id} className="also-play-option">
                      <input type="checkbox" checked={also.includes(d.id)} onChange={() => toggleAlso(d.id)} />
                      <span>
                        {d.lottery.name} · {formatTime(d.drawAt, i18n.language)}
                      </span>
                    </label>
                  ))}
                </div>
                <p className="hint">{t('group.alsoPlayHint')}</p>
              </fieldset>
            )}
            <div className="sell-bar">
              <div className="total-row">
                <span className="total-label">{t('ticket.total')}</span>
                <span className="total money" data-testid="sell-total">
                  {formatMoney(sumMoney(lines.map((l) => l.stake)))}
                </span>
              </div>
              {also.length > 0 && (
                <div className="total-row" data-testid="sell-total-all">
                  <span className="total-label">
                    {t('group.totalAll')} ({t('group.soldOn', { count: also.length + 1 })})
                  </span>
                  <span className="money">{formatMoney(sumMoney(lines.map((l) => l.stake)) * BigInt(also.length + 1))}</span>
                </div>
              )}
              <ErrorBox error={submitError} />
              <button
                type="button"
                className="primary big"
                onClick={() => void submit()}
                disabled={inFlight || lines.length === 0}
                aria-keyshortcuts="F9 Control+Enter"
                aria-describedby={lines.length === 0 ? 'sell-disabled-why' : undefined}
              >
                {inFlight ? t('sell.selling') : t('sell.submit')} <kbd>F9</kbd>
              </button>
              {lines.length === 0 && (
                <p className="hint" id="sell-disabled-why">
                  {t('errors.EMPTY_TICKET')}
                </p>
              )}
            </div>
          </aside>
        )}
      </div>
    </section>
  );
}
