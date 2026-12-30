import type { ErrorCode } from '@lottery/rules-core';
import { validateSchedule } from '@lottery/rules-core';
import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { api, serverNow } from '../../api/client';
import type { Draw, Lottery } from '../../api/types';
import { ErrorBox, Loading } from '../../components/common';
import { defaultSchedule, ScheduleFields, scheduleFromIso, scheduleIssues, scheduleToIso, type ScheduleValue } from '../../components/ScheduleFields';
import { codeText } from '../../lib/errors';
import { centavosToPesosInput, formatMoney, moneyUnitLabel, pesosInputToCentavos } from '../../lib/money';
import { Link, navigate } from '../../lib/router';
import { useResource } from '../../lib/use-resource';

interface FormState {
  lotteryId: string;
  schedule: ScheduleValue;
  single: [string, string, string];
  pair: [string, string, string];
  tripleAll: string;
  tripleTwoOfThree: string;
  twoOfThreeEnabled: boolean;
  limitSingle: string;
  limitPair: string;
  limitTriple: string;
  totalLimit: string;
}

/** New draws start with the seed configuration (brief, Phase 2): 08:00 / 12:50 / 13:00, never in the past (defaultSchedule). */
function initialState(lotteryId: string): FormState {
  return {
    lotteryId,
    schedule: defaultSchedule(serverNow()),
    single: ['60', '8', '4'],
    pair: ['1000', '1000', '100'],
    tripleAll: '20000',
    tripleTwoOfThree: '100',
    twoOfThreeEnabled: true,
    limitSingle: '20',
    limitPair: '20',
    limitTriple: '20',
    totalLimit: '50000',
  };
}

function fromDraw(d: Draw): FormState {
  const p = d.payouts;
  return {
    lotteryId: d.lottery.id,
    schedule: scheduleFromIso(d.openAt, d.cutoffAt, d.drawAt),
    single: [p.single.first, p.single.second, p.single.third],
    pair: [p.pair.firstSecond, p.pair.firstThird, p.pair.secondThird],
    tripleAll: p.triple.all,
    tripleTwoOfThree: p.triple.twoOfThree,
    twoOfThreeEnabled: p.triple.twoOfThreeEnabled,
    limitSingle: centavosToPesosInput(d.defaultLimits.SINGLE),
    limitPair: centavosToPesosInput(d.defaultLimits.PAIR),
    limitTriple: centavosToPesosInput(d.defaultLimits.TRIPLE),
    totalLimit: centavosToPesosInput(d.total.limit),
  };
}

const MULTIPLIER = /^\d+$/;

/** A2: create a draw, or edit one while it is DRAFT (the API refuses with PAYOUTS_LOCKED after). */
export function DrawForm({ drawId }: { drawId?: string }) {
  const { t } = useTranslation();
  const lotteries = useResource(() => api.get<{ lotteries: Lottery[] }>('/api/lotteries'), 'lotteries');
  const existing = useResource(() => (drawId ? api.get<{ draw: Draw }>(`/api/draws/${drawId}`) : Promise.resolve(null)), drawId ?? 'new');
  const [form, setForm] = useState<FormState | null>(null);
  const [problem, setProblem] = useState<ErrorCode | null>(null); // a code, translated on render (follows language switches)
  const [error, setError] = useState<unknown>(undefined);
  const [busy, setBusy] = useState(false);
  const [showIssues, setShowIssues] = useState(false);

  if (lotteries.loading || existing.loading) return <Loading />;
  const firstLottery = lotteries.data?.lotteries[0]?.id ?? '';
  const state = form ?? (existing.data ? fromDraw(existing.data.draw) : initialState(firstLottery));
  const set = (patch: Partial<FormState>) => setForm({ ...state, ...patch });

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setProblem(null);
    setError(undefined);
    const issues = scheduleIssues(state.schedule, serverNow());
    const times = scheduleToIso(state.schedule);
    if (Object.keys(issues).length > 0 || !times || !validateSchedule({ openAt: Date.parse(times.openAt), cutoffAt: Date.parse(times.cutoffAt), drawAt: Date.parse(times.drawAt) }).ok) {
      setShowIssues(true);
      // A closing time already gone could never be opened (D-4); anything else is the order of the times (D-2).
      setProblem(issues.cutoff === 'cutoffPassed' ? 'CUTOFF_PASSED' : 'INVALID_SCHEDULE');
      return;
    }
    const { openAt, cutoffAt, drawAt } = times;
    const multipliers = [...state.single, ...state.pair, state.tripleAll, state.tripleTwoOfThree];
    if (!multipliers.every((m) => MULTIPLIER.test(m))) {
      setProblem('INVALID_PAYOUT');
      return;
    }
    const limits = [state.limitSingle, state.limitPair, state.limitTriple, state.totalLimit].map(pesosInputToCentavos);
    if (limits.some((l) => l === null)) {
      setProblem('INVALID_LIMIT');
      return;
    }
    const [limitSingle, limitPair, limitTriple, totalLimit] = limits as string[];
    const body = {
      lotteryId: state.lotteryId,
      openAt,
      cutoffAt,
      drawAt,
      payouts: {
        single: { first: state.single[0], second: state.single[1], third: state.single[2] },
        pair: { firstSecond: state.pair[0], firstThird: state.pair[1], secondThird: state.pair[2] },
        triple: { all: state.tripleAll, twoOfThree: state.tripleTwoOfThree, twoOfThreeEnabled: state.twoOfThreeEnabled },
      },
      defaultLimits: { SINGLE: limitSingle, PAIR: limitPair, TRIPLE: limitTriple },
      totalLimit,
    };
    setBusy(true);
    try {
      const { draw } = drawId ? await api.put<{ draw: Draw }>(`/api/draws/${drawId}`, body) : await api.post<{ draw: Draw }>('/api/draws', body);
      navigate(`/admin/draws/${draw.id}`);
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };

  const multiplier = (label: string, value: string, onChange: (v: string) => void, name: string) => (
    <label>
      {label}
      <span className="prefix">
        × <input name={name} inputMode="numeric" value={value} onChange={(e) => onChange(e.target.value)} className="short" />
      </span>
    </label>
  );
  const pesos = (label: string, value: string, onChange: (v: string) => void, name: string) => (
    <label>
      {label}
      <span className="prefix">
        {moneyUnitLabel()} <input name={name} inputMode="numeric" value={value} onChange={(e) => onChange(e.target.value)} className="short" />
      </span>
    </label>
  );

  return (
    <section>
      <header className="page-hero">
        <Link to={drawId ? `/admin/draws/${drawId}` : '/admin/draws'} className="back">
          ← {t('common.back')}
        </Link>
        <h1>{drawId ? t('drawForm.editTitle') : t('drawForm.newTitle')}</h1>
      </header>
      <ErrorBox error={lotteries.error ?? existing.error} />
      {lotteries.data?.lotteries.length === 0 ? (
        <p>
          {t('drawForm.noLottery')} <Link to="/admin/lotteries">{t('nav.lotteries')}</Link>
        </p>
      ) : (
        <form onSubmit={(e) => void submit(e)} className="card form-grid">
          <fieldset>
            <legend>{t('drawForm.schedule')}</legend>
            <label>
              {t('draws.lottery')}
              <select name="lotteryId" value={state.lotteryId} onChange={(e) => set({ lotteryId: e.target.value })}>
                {lotteries.data?.lotteries.map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.name}
                  </option>
                ))}
              </select>
            </label>
            <ScheduleFields value={state.schedule} onChange={(schedule) => set({ schedule })} showIssues={showIssues} />
          </fieldset>
          <details className="advanced" open={drawId !== undefined}>
            <summary>
              <span className="advanced-title">{t('drawForm.advanced')}</span>
              <span className="advanced-summary">
                {t('drawForm.advancedSummary', {
                  single: state.single.map((m) => `×${m}`).join(' / '),
                  pair: state.pair.map((m) => `×${m}`).join(' / '),
                  triple: `×${state.tripleAll}`,
                  limit: formatMoney(pesosInputToCentavos(state.limitSingle) ?? '0'),
                  total: formatMoney(pesosInputToCentavos(state.totalLimit) ?? '0'),
                })}
              </span>
            </summary>
            <div className="advanced-grid">
          <fieldset>
            <legend>{t('drawForm.payouts')}</legend>
            <p className="hint">{t('drawForm.payoutsHint')}</p>
            <div className="row">
              {multiplier(t('drawForm.singleFirst'), state.single[0], (v) => set({ single: [v, state.single[1], state.single[2]] }), 'singleFirst')}
              {multiplier(t('drawForm.singleSecond'), state.single[1], (v) => set({ single: [state.single[0], v, state.single[2]] }), 'singleSecond')}
              {multiplier(t('drawForm.singleThird'), state.single[2], (v) => set({ single: [state.single[0], state.single[1], v] }), 'singleThird')}
            </div>
            <div className="row">
              {multiplier(t('drawForm.pairFirstSecond'), state.pair[0], (v) => set({ pair: [v, state.pair[1], state.pair[2]] }), 'pairFirstSecond')}
              {multiplier(t('drawForm.pairFirstThird'), state.pair[1], (v) => set({ pair: [state.pair[0], v, state.pair[2]] }), 'pairFirstThird')}
              {multiplier(t('drawForm.pairSecondThird'), state.pair[2], (v) => set({ pair: [state.pair[0], state.pair[1], v] }), 'pairSecondThird')}
            </div>
            <div className="row">
              {multiplier(t('drawForm.tripleAll'), state.tripleAll, (v) => set({ tripleAll: v }), 'tripleAll')}
              {multiplier(t('drawForm.tripleTwoOfThree'), state.tripleTwoOfThree, (v) => set({ tripleTwoOfThree: v }), 'tripleTwoOfThree')}
              <label className="check">
                <input type="checkbox" checked={state.twoOfThreeEnabled} onChange={(e) => set({ twoOfThreeEnabled: e.target.checked })} /> {t('drawForm.twoOfThreeEnabled')}
              </label>
            </div>
          </fieldset>
          <fieldset>
            <legend>{t('drawForm.limits')}</legend>
            <p className="hint">{t('drawForm.limitsHint')}</p>
            <div className="row">
              {pesos(t('bet.SINGLE'), state.limitSingle, (v) => set({ limitSingle: v }), 'limitSingle')}
              {pesos(t('bet.PAIR'), state.limitPair, (v) => set({ limitPair: v }), 'limitPair')}
              {pesos(t('bet.TRIPLE'), state.limitTriple, (v) => set({ limitTriple: v }), 'limitTriple')}
              {pesos(t('drawForm.totalLimit'), state.totalLimit, (v) => set({ totalLimit: v }), 'totalLimit')}
            </div>
          </fieldset>
            </div>
          </details>
          {problem && (
            <p role="alert" className="error">
              {codeText(t, problem)}
            </p>
          )}
          <ErrorBox error={error} />
          <button type="submit" className="primary" disabled={busy} title={busy ? t('common.working') : undefined}>
            {drawId ? t('common.save') : t('drawForm.create')}
          </button>
        </form>
      )}
    </section>
  );
}
