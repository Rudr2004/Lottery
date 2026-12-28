import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '../../api/client';
import type { Draw, PrizeSummary, Winners } from '../../api/types';
import { Balls, ErrorBox, Loading, Money, Notice } from '../../components/common';
import { DEFAULT_SETTINGS } from '@lottery/rules-core';
import { formatMoney } from '../../lib/money';
import { digitsFor } from '../../lib/numbers';
import { useResource } from '../../lib/use-resource';
import { DrawTabs } from './DrawDetail';

const POSITION_KEYS = ['results.position1', 'results.position2', 'results.position3'] as const;

/**
 * A6: enter the three results, see what they pay (winning tickets, total payout) and confirm.
 * A correction follows the same steps, only while no ticket is paid; otherwise the screen says why
 * it is locked. The server decides both (RESULTS_NOT_ALLOWED_YET, RESULTS_LOCKED_PAID).
 */
export function Results({ drawId }: { drawId: string }) {
  const { t } = useTranslation();
  const [tick, setTick] = useState(0);
  const draw = useResource(() => api.get<{ draw: Draw }>(`/api/draws/${drawId}`), `${drawId}|${tick}`);
  const winners = useResource(() => api.get<Winners>(`/api/draws/${drawId}/winners`), `${drawId}|w|${tick}`);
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
    </DrawTabs>
  );
}
