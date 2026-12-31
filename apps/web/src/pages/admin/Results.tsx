import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '../../api/client';
import type { BetType, Draw, PrizeSummary, WatchBoard, Winners } from '../../api/types';
import { Balls, ErrorBox, Loading, Money, Notice } from '../../components/common';
import { DEFAULT_SETTINGS } from '@lottery/rules-core';
import { percentOf } from '../../lib/chart';
import { formatMoney } from '../../lib/money';
import { digitsFor } from '../../lib/numbers';
import { useResource } from '../../lib/use-resource';
import { DrawTabs } from './DrawDetail';

const POSITION_KEYS = ['results.position1', 'results.position2', 'results.position3'] as const;

/** Rows shown before "Show all": the numbers that matter most while entering results. */
const TOP_ROWS = 10;

const BET_TYPES_SHOWN: readonly BetType[] = ['SINGLE', 'PAIR', 'TRIPLE'];

/** One play as it was sold, with everything bet on it: a quiniela number, a palé or a tripleta. */
interface PlayRow {
  readonly key: string;
  readonly betType: BetType;
  readonly numbers: readonly number[];
  readonly lines: number;
  readonly stake: bigint;
  /** What those lines pay at best: quiniela 1st, palé's best pair, tripleta all three. */
  readonly ifHit: bigint;
}

type BetFilter = 'all' | BetType;
type SortKey = 'total' | 'plays' | 'ifHit' | 'number';

/** The watch board's quiniela numbers (only those with money), palés and tripletas, as one list. */
function playRows(board: WatchBoard): PlayRow[] {
  const singles = board.numbers
    .filter((n) => BigInt(n.stake) > 0n)
    .map((n) => ({ key: `S${n.number}`, betType: 'SINGLE' as const, numbers: [n.number], lines: n.lines, stake: BigInt(n.stake), ifHit: BigInt(n.ifFirst) }));
  const combos = (type: 'PAIR' | 'TRIPLE', list: WatchBoard['pairs']) =>
    list.map((c) => ({ key: `${type[0]}${c.numbers.join('-')}`, betType: type, numbers: c.numbers, lines: c.lines, stake: BigInt(c.stake), ifHit: BigInt(c.ifHit) }));
  return [...singles, ...combos('PAIR', board.pairs), ...combos('TRIPLE', board.triples)];
}

/** Numbers in order, shorter plays first: 7 before 7-12 before 7-12-30. */
function byNumbers(a: PlayRow, b: PlayRow): number {
  for (let i = 0; i < Math.min(a.numbers.length, b.numbers.length); i++) {
    const d = a.numbers[i]! - b.numbers[i]!;
    if (d !== 0) return d;
  }
  return a.numbers.length - b.numbers.length;
}

/** Highest first for amounts and play counts, lowest first for the numbers; ties by total, then numbers. */
function compareRows(sort: SortKey): (a: PlayRow, b: PlayRow) => number {
  const desc = (x: bigint, y: bigint) => (y > x ? 1 : y < x ? -1 : 0);
  const byTotal = (a: PlayRow, b: PlayRow) => desc(a.stake, b.stake) || byNumbers(a, b);
  switch (sort) {
    case 'total':
      return byTotal;
    case 'plays':
      return (a, b) => b.lines - a.lines || byTotal(a, b);
    case 'ifHit':
      return (a, b) => desc(a.ifHit, b.ifHit) || byTotal(a, b);
    case 'number':
      return byNumbers;
  }
}

/**
 * D86: the plays bet most in the draw, grouped as they were sold: a quiniela number, a palé (both
 * numbers together) or a tripleta (all three together), highest total first, with the play count
 * and what they pay at best. A play whose numbers all appear in `results` (the results being
 * reviewed, or those entered) is marked. Search by number, filter by bet type (or the plays in the
 * results) and sort. Read only.
 */
function TopNumbers({ rows, results }: { rows: readonly PlayRow[]; results: readonly number[] | null }) {
  const { t } = useTranslation();
  const [all, setAll] = useState(false);
  const [query, setQuery] = useState('');
  const [betFilter, setBetFilter] = useState<BetFilter>('all');
  const [sort, setSort] = useState<SortKey>('total');
  const [onlyResults, setOnlyResults] = useState(false);
  const digits = digitsFor(DEFAULT_SETTINGS.numberMax);
  const search = query.replace(/\D/g, '');
  const filtering = search !== '' || betFilter !== 'all' || (onlyResults && results !== null);
  const isHit = (row: PlayRow) => results !== null && row.numbers.every((n) => results.includes(n));
  const matches = (n: number) => String(n).padStart(digits, '0').startsWith(search) || String(n) === search;
  const filtered = rows
    .filter((row) => search === '' || row.numbers.some(matches))
    .filter((row) => betFilter === 'all' || row.betType === betFilter)
    .filter((row) => !onlyResults || results === null || isHit(row))
    .sort(compareRows(sort));
  const shown = all ? filtered : filtered.slice(0, TOP_ROWS);
  const top = rows.reduce((max, row) => (row.stake > max ? row.stake : max), 0n);
  const clear = () => {
    setQuery('');
    setBetFilter('all');
    setSort('total');
    setOnlyResults(false);
  };
  return (
    <div className="card top-numbers" data-testid="top-numbers">
      <h2>{t('results.topNumbers')}</h2>
      <p className="hint">{t('results.topNumbersHint')}</p>
      {rows.length === 0 ? (
        <p className="muted">{t('results.noBets')}</p>
      ) : (
        <>
          <div className="top-filters" role="search">
            <label className="top-search">
              {t('results.search')}
              <input
                type="search"
                inputMode="numeric"
                value={query}
                maxLength={digits}
                placeholder={t('results.searchPlaceholder')}
                onChange={(e) => setQuery(e.target.value.replace(/\D/g, '').slice(0, digits))}
                data-testid="top-search"
              />
            </label>
            <label>
              {t('results.betBy')}
              <select value={betFilter} onChange={(e) => setBetFilter(e.target.value as BetFilter)} data-testid="top-bet-filter">
                <option value="all">{t('results.allTypes')}</option>
                {BET_TYPES_SHOWN.map((type) => (
                  <option key={type} value={type}>
                    {t(`bet.${type}`)}
                  </option>
                ))}
              </select>
            </label>
            <label>
              {t('results.sortBy')}
              <select value={sort} onChange={(e) => setSort(e.target.value as SortKey)} data-testid="top-sort">
                <option value="total">{t('results.sortTotal')}</option>
                <option value="plays">{t('results.sortPlays')}</option>
                <option value="ifHit">{t('results.sortIfFirst')}</option>
                <option value="number">{t('results.sortNumber')}</option>
              </select>
            </label>
            {results !== null && (
              <label className="check">
                <input type="checkbox" checked={onlyResults} onChange={(e) => setOnlyResults(e.target.checked)} />
                {t('results.onlyInResults')}
              </label>
            )}
            <span className="top-filters-end">
              <span className="muted" aria-live="polite">
                {t('results.showingCount', { shown: filtered.length, total: rows.length })}
              </span>
              {(filtering || sort !== 'total') && (
                <button type="button" className="ghost" onClick={clear}>
                  {t('results.clearFilters')}
                </button>
              )}
            </span>
          </div>
          {filtered.length === 0 ? (
            <p className="muted top-empty">{t('results.noMatches')}</p>
          ) : (
            <div className="table-scroll">
              <table>
                <thead>
                  <tr>
                    <th className="num">{t('results.srNo')}</th>
                    <th>{t('results.number')}</th>
                    <th className="center">{t('results.betBy')}</th>
                    <th className="money">{t('results.totalBet')}</th>
                    <th className="money">{t('results.ifFirst')}</th>
                  </tr>
                </thead>
                <tbody>
                  {shown.map((row, i) => {
                    const hit = isHit(row);
                    return (
                      <tr key={row.key} className={hit ? 'hit' : undefined}>
                        <td className="num muted">{i + 1}</td>
                        <td>
                          <span className="top-number">
                            <Balls numbers={row.numbers} />
                            {hit && <span className="label label-success">{t('results.inResults')}</span>}
                          </span>
                        </td>
                        <td className="center">
                          <span className={`top-type top-type-${row.betType.toLowerCase()}`}>{t(`bet.${row.betType}`)}</span>
                        </td>
                        <td className="money">
                          <span className="top-total">
                            <span className="top-total-line">
                              <span className="top-plays">{t('results.playsCount', { count: row.lines })}</span>
                              <strong>
                                <Money value={row.stake.toString()} />
                              </strong>
                            </span>
                            <span className="top-bar" aria-hidden="true">
                              <span style={{ width: percentOf(row.stake, top) }} />
                            </span>
                          </span>
                        </td>
                        <td className="money">{row.ifHit > 0n ? <Money value={row.ifHit.toString()} /> : <span className="muted">—</span>}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
          {filtered.length > TOP_ROWS && (
            <button type="button" className="link" onClick={() => setAll((v) => !v)} aria-expanded={all}>
              {all ? t('results.showTop', { count: TOP_ROWS }) : t('results.showAll', { count: filtered.length })}
            </button>
          )}
        </>
      )}
    </div>
  );
}

const BET_TYPE_ORDER: readonly BetType[] = ['SINGLE', 'PAIR', 'TRIPLE'];

/** Sales − prizes on these results: the house's profit (green) or loss (red), with the totals it comes from. */
function ProfitSummary({ summary }: { summary: PrizeSummary }) {
  const { t } = useTranslation();
  const net = BigInt(summary.net);
  const loss = net < 0n;
  return (
    <div className={`pnl ${loss ? 'pnl-loss' : 'pnl-profit'}`} data-testid="profit-summary">
      <span className="pnl-part">
        <span className="pnl-label">{t('results.totalSales')}</span>
        <Money value={summary.totalSales} />
      </span>
      <span className="pnl-op" aria-hidden="true">
        −
      </span>
      <span className="pnl-part">
        <span className="pnl-label">{t('results.totalPrizes')}</span>
        <Money value={summary.totalPayout} />
      </span>
      <span className="pnl-op" aria-hidden="true">
        =
      </span>
      <span className="pnl-part pnl-net" data-testid="profit-net">
        <span className="pnl-label">{loss ? t('results.loss') : t('results.profit')}</span>
        <Money value={(loss ? -net : net).toString()} />
      </span>
    </div>
  );
}

/** Every bet of the draw by type (singles, pairs, triples), grouped by combination, winners first. */
function BetsByType({ summary }: { summary: PrizeSummary }) {
  const { t } = useTranslation();
  const [tab, setTab] = useState<BetType>(() => BET_TYPE_ORDER.find((b) => summary.byType[b].lines > 0) ?? 'SINGLE');
  const current = summary.byType[tab];
  return (
    <div className="bets-by-type" data-testid="bets-by-type">
      <h3>{t('results.betsByType')}</h3>
      <div className="bet-tabs" role="tablist" aria-label={t('results.betsByType')}>
        {BET_TYPE_ORDER.map((betType) => {
          const s = summary.byType[betType];
          return (
            <button key={betType} type="button" role="tab" aria-selected={tab === betType} onClick={() => setTab(betType)} data-testid={`bets-tab-${betType}`}>
              <span className="bet-tab-name">{t(`bet.${betType}`)}</span>
              <span className="bet-tab-meta">
                {t('results.betsCount', { count: s.lines })} · <Money value={s.sales} />
              </span>
              {BigInt(s.prizes) > 0n && (
                <span className="bet-tab-prize">
                  {t('results.pays')} <Money value={s.prizes} />
                </span>
              )}
            </button>
          );
        })}
      </div>
      {current.bets.length === 0 ? (
        <p className="muted">{t('results.noBetsOfType')}</p>
      ) : (
        <div className="table-scroll" role="tabpanel">
          <table data-testid={`bets-${tab}`}>
            <thead>
              <tr>
                <th>{t('results.bet')}</th>
                <th className="num">{t('results.playsHeader')}</th>
                <th className="money">{t('results.totalBet')}</th>
                <th className="money">{t('results.prize')}</th>
              </tr>
            </thead>
            <tbody>
              {current.bets.map((bet) => {
                const wins = BigInt(bet.prize) > 0n;
                return (
                  <tr key={bet.numbers.join('-')} className={wins ? 'hit' : undefined}>
                    <td>
                      <span className="top-number">
                        <Balls numbers={bet.numbers} />
                        {wins && <span className="label label-success">{t('results.wins')}</span>}
                      </span>
                    </td>
                    <td className="num">{bet.lines}</td>
                    <td className="money">
                      <Money value={bet.stake} />
                    </td>
                    <td className="money">{wins ? <strong><Money value={bet.prize} /></strong> : <span className="muted">—</span>}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

/**
 * A6: enter the three results, see what they pay (winning tickets, total payout) and confirm.
 * Below, the plays bet most in the draw (D86), so the admin sees where the money is.
 * A correction follows the same steps, only while no ticket is paid; otherwise the screen says why
 * it is locked. The server decides both (RESULTS_NOT_ALLOWED_YET, RESULTS_LOCKED_PAID).
 */
export function Results({ drawId }: { drawId: string }) {
  const { t } = useTranslation();
  const [tick, setTick] = useState(0);
  const draw = useResource(() => api.get<{ draw: Draw }>(`/api/draws/${drawId}`), `${drawId}|${tick}`);
  const winners = useResource(() => api.get<Winners>(`/api/draws/${drawId}/winners`), `${drawId}|w|${tick}`);
  const plays = useResource(() => api.get<WatchBoard>(`/api/draws/${drawId}/watch`), `${drawId}|n|${tick}`);
  // Sales, prizes, profit or loss and bets by type for the results already entered (null before).
  const saved = useResource(() => api.get<{ summary: PrizeSummary | null }>(`/api/draws/${drawId}/results/summary`), `${drawId}|s|${tick}`);
  const [values, setValues] = useState<[string, string, string]>(['', '', '']);
  const [preview, setPreview] = useState<PrizeSummary | null>(null);
  const [done, setDone] = useState<PrizeSummary | null>(null);
  const [error, setError] = useState<unknown>(undefined);
  const [busy, setBusy] = useState(false);

  const results = values.map((v) => (/^\d{1,3}$/.test(v.trim()) ? Number.parseInt(v.trim(), 10) : -1));

  const askPreview = async (event: FormEvent) => {
    event.preventDefault();
    setError(undefined);
    setDone(null);
    setBusy(true);
    try {
      setPreview((await api.post<{ preview: PrizeSummary }>(`/api/draws/${drawId}/results/preview`, { results })).preview);
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };

  const confirm = async () => {
    setBusy(true);
    setError(undefined);
    try {
      const { summary } = await api.put<{ summary: PrizeSummary }>(`/api/draws/${drawId}/results`, { results });
      setDone(summary);
      setPreview(null);
      setValues(['', '', '']);
      setTick((n) => n + 1);
    } catch (e) {
      setError(e);
      setPreview(null);
    } finally {
      setBusy(false);
    }
  };

  const d = draw.data?.draw;
  const paid = winners.data ? BigInt(winners.data.totals.paid) : 0n;
  const paidCount = winners.data?.tickets.filter((w) => w.payment).length ?? 0;
  const locked = d?.status === 'RESULTS_ENTERED' && paid > 0n;

  return (
    <DrawTabs drawId={drawId} refreshKey={tick} onChanged={() => setTick((n) => n + 1)}>
      {(draw.loading || winners.loading) && !d && <Loading />}
      <ErrorBox error={draw.error ?? winners.error} />
      {done && <Notice>{t('results.saved', { count: done.winningTickets, total: formatMoney(done.totalPayout) })}</Notice>}
      {d?.results && (
        <p className="card results-board">
          {t('results.results')} <strong className="big-numbers" data-testid="results">
            <Balls numbers={d.results} />
          </strong>
        </p>
      )}
      {locked && (
        <p role="status" className="warning-box" data-testid="results-locked">
          {t('results.lockedPaid', { count: paidCount, total: formatMoney(paid) })}
        </p>
      )}
      {d && !locked && (
        <div className="card">
          <h2>{d.results ? t('results.correct') : t('results.enter')}</h2>
          <form className="inline results-entry" onSubmit={(e) => void askPreview(e)}>
            {([0, 1, 2] as const).map((i) => (
              <label key={i}>
                {t(POSITION_KEYS[i])}
                <input
                  name={`r${i + 1}`}
                  inputMode="numeric"
                  autoComplete="off"
                  maxLength={digitsFor(DEFAULT_SETTINGS.numberMax)}
                  value={values[i]}
                  onChange={(e) => {
                    const next: [string, string, string] = [...values];
                    next[i] = e.target.value.replace(/\D/g, '');
                    setValues(next);
                    setPreview(null);
                  }}
                  required
                />
              </label>
            ))}
            <button type="submit" disabled={busy} title={busy ? t('common.working') : undefined}>
              {t('results.preview')}
            </button>
          </form>
        </div>
      )}
      {preview && (
        <div className="card confirm-box" role="group" aria-label={t('results.confirmTitle')}>
          <h2>{t('results.confirmTitle')}</h2>
          <p>
            {t('results.results')} <Balls numbers={preview.results} />
          </p>
          <p data-testid="preview-summary">
            {t('results.previewSummary', { winners: preview.winningTickets, tickets: preview.tickets })} <Money value={preview.totalPayout} />
          </p>
          <ProfitSummary summary={preview} />
          <BetsByType key={preview.results.join('-')} summary={preview} />
          <div className="confirm-actions">
            <button type="button" className="primary" onClick={() => void confirm()} disabled={busy} title={busy ? t('common.working') : undefined}>
              {t('results.confirm')}
            </button>{' '}
            <button type="button" onClick={() => setPreview(null)}>
              {t('common.cancel')}
            </button>
          </div>
        </div>
      )}
      {!preview && saved.data?.summary && (
        <div className="card" data-testid="saved-summary">
          <h2>{t('results.summaryTitle')}</h2>
          <ProfitSummary summary={saved.data.summary} />
          <BetsByType key={saved.data.summary.results.join('-')} summary={saved.data.summary} />
        </div>
      )}
      <ErrorBox error={saved.error} />
      <ErrorBox error={error} />
      {plays.data && <TopNumbers rows={playRows(plays.data)} results={preview?.results ?? d?.results ?? null} />}
      <ErrorBox error={plays.error} />
    </DrawTabs>
  );
}
