import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '../../api/client';
import type { Draw, NumberExposure, PrizeSummary, Winners } from '../../api/types';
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

const BET_KEYS = [
  ['single', 'bet.SINGLE'],
  ['pair', 'bet.PAIR'],
  ['triple', 'bet.TRIPLE'],
] as const;

/**
 * D86: the numbers bet most in the draw, highest total first: the total (with its play count), the
 * bet types it was played in (only those with money on them), and what the quiniela plays pay if
 * the number comes out 1st. Numbers in `results` (the results being reviewed, or those entered) are
 * marked. Read only.
 */
function TopNumbers({ rows, results }: { rows: readonly NumberExposure[]; results: readonly number[] | null }) {
  const { t } = useTranslation();
  const [all, setAll] = useState(false);
  const shown = all ? rows : rows.slice(0, TOP_ROWS);
  const top = rows[0] ? BigInt(rows[0].total) : 0n;
  return (
    <div className="card top-numbers" data-testid="top-numbers">
      <h2>{t('results.topNumbers')}</h2>
      <p className="hint">{t('results.topNumbersHint')}</p>
      {rows.length === 0 ? (
        <p className="muted">{t('results.noBets')}</p>
      ) : (
        <>
          <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  <th className="num">#</th>
                  <th>{t('results.number')}</th>
                  <th className="money">{t('results.totalBet')}</th>
                  <th>{t('results.betBy')}</th>
                  <th className="money">{t('results.ifFirst')}</th>
                </tr>
              </thead>
              <tbody>
                {shown.map((row, i) => {
                  const hit = results?.includes(row.number) ?? false;
                  return (
                    <tr key={row.number} className={hit ? 'hit' : undefined}>
                      <td className="num muted">{i + 1}</td>
                      <td>
                        <span className="top-number">
                          <Balls numbers={[row.number]} />
                          {hit && <span className="label label-success">{t('results.inResults')}</span>}
                        </span>
                      </td>
                      <td className="money">
                        <span className="top-total">
                          <strong>
                            <Money value={row.total} />
                          </strong>
                          <span className="top-bar" aria-hidden="true">
                            <span style={{ width: percentOf(BigInt(row.total), top) }} />
                          </span>
                          <span className="top-plays">{t('results.playsCount', { count: row.lines })}</span>
                        </span>
                      </td>
                      <td>
                        <span className="top-types">
                          {BET_KEYS.filter(([field]) => BigInt(row[field]) > 0n).map(([field, label]) => (
                            <span key={field} className="top-type">
                              {t(label)} <Money value={row[field]} />
                            </span>
                          ))}
                        </span>
                      </td>
                      <td className="money">{BigInt(row.singleIfFirst) > 0n ? <Money value={row.singleIfFirst} /> : <span className="muted">—</span>}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          {rows.length > TOP_ROWS && (
            <button type="button" className="link" onClick={() => setAll((v) => !v)} aria-expanded={all}>
              {all ? t('results.showTop', { count: TOP_ROWS }) : t('results.showAll', { count: rows.length })}
            </button>
          )}
        </>
      )}
    </div>
  );
}

/**
 * A6: enter the three results, see what they pay (winning tickets, total payout) and confirm.
 * Below, the numbers bet most in the draw (D86), so the admin sees where the money is.
 * A correction follows the same steps, only while no ticket is paid; otherwise the screen says why
 * it is locked. The server decides both (RESULTS_NOT_ALLOWED_YET, RESULTS_LOCKED_PAID).
 */
export function Results({ drawId }: { drawId: string }) {
  const { t } = useTranslation();
  const [tick, setTick] = useState(0);
  const draw = useResource(() => api.get<{ draw: Draw }>(`/api/draws/${drawId}`), `${drawId}|${tick}`);
  const winners = useResource(() => api.get<Winners>(`/api/draws/${drawId}/winners`), `${drawId}|w|${tick}`);
  const exposure = useResource(() => api.get<{ numbers: NumberExposure[] }>(`/api/draws/${drawId}/numbers`), `${drawId}|n|${tick}`);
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
          <button type="button" className="primary" onClick={() => void confirm()} disabled={busy} title={busy ? t('common.working') : undefined}>
            {t('results.confirm')}
          </button>{' '}
          <button type="button" onClick={() => setPreview(null)}>
            {t('common.cancel')}
          </button>
        </div>
      )}
      <ErrorBox error={error} />
      {exposure.data && <TopNumbers rows={exposure.data.numbers} results={preview?.results ?? d?.results ?? null} />}
      <ErrorBox error={exposure.error} />
    </DrawTabs>
  );
}
