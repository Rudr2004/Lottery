import { useState, type FormEvent, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { api, serverNow } from '../../api/client';
import type { Draw } from '../../api/types';
import { ConfirmButton, Countdown, DateTime, ErrorBox, Loading, Money, Notice, Numbers, Progress, Status } from '../../components/common';
import { ScheduleFields, scheduleFromIso, scheduleIssues, scheduleToIso } from '../../components/ScheduleFields';
import { Link, navigate, useRoute } from '../../lib/router';
import { useResource } from '../../lib/use-resource';

/**
 * Header and tabs shared by the draw pages: summary, limits (A3), results (A6), winners (A7),
 * report (A8). The header carries the status and the main action for the draw's state: edit,
 * delete (D-9, with confirmation) or open a draft, close sales early (with confirmation), enter
 * results once sales are closed.
 */
export function DrawTabs({ drawId, children, onChanged, refreshKey }: { drawId: string; children: ReactNode; onChanged?: () => void; refreshKey?: number }) {
  const { t } = useTranslation();
  const route = useRoute();
  const [tick, setTick] = useState(0);
  const draw = useResource(() => api.get<{ draw: Draw }>(`/api/draws/${drawId}`), `${drawId}|${route.path}|${tick}|${refreshKey ?? 0}`);
  const [error, setError] = useState<unknown>(undefined);
  const [busy, setBusy] = useState(false);
  const tabs = [
    ['', t('drawTabs.summary')],
    ['/limits', t('drawTabs.limits')],
    ['/results', t('drawTabs.results')],
    ['/winners', t('drawTabs.winners')],
    ['/report', t('drawTabs.report')],
  ] as const;
  const base = `/admin/draws/${drawId}`;

  const act = async (action: 'open' | 'close') => {
    setBusy(true);
    setError(undefined);
    try {
      await api.post(`/api/draws/${drawId}/${action}`);
      setTick((n) => n + 1);
      onChanged?.();
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };

  // D-9: a draft is deleted for good; the admin goes back to the list of draws.
  const remove = async () => {
    setBusy(true);
    setError(undefined);
    try {
      await api.delete(`/api/draws/${drawId}`);
      navigate('/admin/draws');
    } catch (e) {
      setError(e);
      setBusy(false);
    }
  };

  const d = draw.data?.draw;
  const salesOver = d !== undefined && (d.status === 'CLOSED' || (d.status === 'OPEN' && new Date(d.cutoffAt).getTime() <= serverNow()));
  return (
    <section>
      <header className="page-hero">
        <Link to="/admin/draws" className="back">
          ← {t('common.back')}
        </Link>
        <div className="page-head">
          {d ? (
            <h1>
              <span>
                {d.lottery.name} — <DateTime iso={d.drawAt} />
              </span>
              <Status status={d.status} />
            </h1>
          ) : (
            <Loading />
          )}
          {d && (
            <div className="actions">
              {d.status === 'DRAFT' && (
                <>
                  <Link to={`${base}/edit`} className="button">
                    {t('common.edit')}
                  </Link>
                  <ConfirmButton className="danger-outline" label={t('drawDetail.delete')} question={t('drawDetail.deleteQuestion')} onConfirm={() => void remove()} disabled={busy} />
                  <button type="button" className="primary" onClick={() => void act('open')} disabled={busy} title={busy ? t('common.working') : undefined}>
                    {t('drawDetail.open')}
                  </button>
                </>
              )}
              {d.status === 'OPEN' && !salesOver && (
                <ConfirmButton className="danger-outline" label={t('drawDetail.closeEarly')} question={t('drawDetail.closeQuestion')} onConfirm={() => void act('close')} disabled={busy} />
              )}
              {salesOver && route.path !== `${base}/results` && (
                <button type="button" className="primary" onClick={() => navigate(`${base}/results`)}>
                  {t('drawDetail.enterResults')}
                </button>
              )}
            </div>
          )}
        </div>
        <ErrorBox error={error} />
        <nav className="tabs" aria-label={t('drawTabs.label')}>
          {tabs.map(([suffix, label]) => (
            <Link key={suffix} to={`${base}${suffix}`} aria-current={route.path === `${base}${suffix}` ? 'page' : undefined}>
              {label}
            </Link>
          ))}
        </nav>
      </header>
      {children}
    </section>
  );
}

const percent = (consumed: string, limit: string): string => {
  const l = BigInt(limit);
  if (l === 0n) return '0';
  const p = (BigInt(consumed) * 100n) / l;
  return p === 0n && BigInt(consumed) > 0n ? '<1' : p.toString(); // something sold never reads as 0 %
};

const times = (value: string) => `×${value}`;

/** For the schedule timeline: a moment already reached (server clock) is drawn filled. */
const passed = (iso: string) => new Date(iso).getTime() <= serverNow();

/**
 * D-8: an opened draw whose opening time has not come yet is not on sale; until then the admin can
 * still change its times (payouts stay locked). The server decides (rules-core canEditSchedule).
 */
function NotOnSaleYet({ draw, onSaved }: { draw: Draw; onSaved: () => void }) {
  const { t } = useTranslation();
  const initial = () => scheduleFromIso(draw.openAt, draw.cutoffAt, draw.drawAt);
  const [editing, setEditing] = useState(false);
  const [state, setState] = useState(initial);
  const [showIssues, setShowIssues] = useState(false);
  const [error, setError] = useState<unknown>(undefined);
  const [busy, setBusy] = useState(false);

  const save = async (event: FormEvent) => {
    event.preventDefault();
    setError(undefined);
    const times = scheduleToIso(state);
    if (!times || Object.keys(scheduleIssues(state, serverNow())).length > 0) {
      setShowIssues(true); // the fields say what is wrong
      return;
    }
    setBusy(true);
    try {
      await api.put(`/api/draws/${draw.id}/schedule`, times);
      setEditing(false);
      onSaved();
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="not-on-sale" data-testid="not-on-sale">
      <p>
        {t('drawDetail.notOnSaleYet')} {t('sell.opensIn')} <Countdown to={draw.openAt} onZero={onSaved} />
      </p>
      {!editing ? (
        <button
          type="button"
          onClick={() => {
            setState(initial());
            setShowIssues(false);
            setEditing(true);
          }}
        >
          {t('drawDetail.editTimes')}
        </button>
      ) : (
        <form className="schedule-edit" onSubmit={(e) => void save(e)} aria-label={t('drawDetail.editTimes')}>
          <ScheduleFields value={state} onChange={setState} showIssues={showIssues} />
          <p className="hint">{t('drawDetail.editTimesHint')}</p>
          <ErrorBox error={error} />
          <div className="form-actions">
            <button type="submit" className="primary" disabled={busy}>
              {t('drawDetail.saveTimes')}
            </button>
            <button type="button" className="link" onClick={() => setEditing(false)}>
              {t('common.cancel')}
            </button>
          </div>
        </form>
      )}
    </div>
  );
}

/** A2 detail: times, countdown to cut-off, total sold against the draw limit, payouts. */
export function DrawDetail({ drawId }: { drawId: string }) {
  const { t } = useTranslation();
  const [tick, setTick] = useState(0);
  const draw = useResource(() => api.get<{ draw: Draw }>(`/api/draws/${drawId}`), `${drawId}|${tick}`, { refreshMs: 10_000 });

  const [timesSaved, setTimesSaved] = useState(false);

  const d = draw.data?.draw;
  return (
    <DrawTabs drawId={drawId} key={tick} onChanged={() => setTick((n) => n + 1)}>
      <ErrorBox error={draw.error} />
      {timesSaved && <Notice>{t('drawDetail.timesSaved')}</Notice>}
      {draw.loading && !d && <Loading />}
      {d && (
        <>
          <div className="detail-grid">
            <div className="card">
              <h2>{t('drawForm.schedule')}</h2>
              <dl className="facts timeline">
                <dt className={passed(d.openAt) ? 'passed' : undefined}>{t('draws.opens')}</dt>
                <dd>
                  <DateTime iso={d.openAt} />
                </dd>
                <dt className={passed(d.cutoffAt) ? 'passed' : undefined}>{t('draws.cutoff')}</dt>
                <dd>
                  <DateTime iso={d.cutoffAt} />
                  {d.status === 'OPEN' && new Date(d.cutoffAt).getTime() > serverNow() && (
                    <>
                      {' '}
                      ({t('sell.closesIn')} <Countdown to={d.cutoffAt} onZero={() => setTick((n) => n + 1)} />)
                    </>
                  )}
                </dd>
                <dt className={passed(d.drawAt) ? 'passed' : undefined}>{t('draws.drawTime')}</dt>
                <dd>
                  <DateTime iso={d.drawAt} />
                </dd>
                {d.results && (
                  <>
                    <dt>{t('results.results')}</dt>
                    <dd>
                      <Numbers numbers={d.results} />
                    </dd>
                  </>
                )}
              </dl>
              {d.status === 'OPEN' && !passed(d.openAt) && (
                <NotOnSaleYet
                  draw={d}
                  onSaved={() => {
                    setTimesSaved(true);
                    setTick((n) => n + 1);
                  }}
                />
              )}
            </div>
            <div className="card">
              <h2>{t('draws.sold')}</h2>
              <p className="stat" data-testid="draw-sold">
                <span className="value">
                  <Money value={d.total.consumed} /> / <Money value={d.total.limit} /> ({percent(d.total.consumed, d.total.limit)}%)
                </span>
              </p>
              <Progress consumed={d.total.consumed} limit={d.total.limit} label={t('draws.sold')} />
            </div>
          </div>
          <div className="card">
            <h2>{t('drawForm.payouts')}</h2>
            <table className="payouts-table">
              <tbody>
                <tr>
                  <td>{t('bet.SINGLE')}</td>
                  <td>
                    {t('payout.first')} <strong>{times(d.payouts.single.first)}</strong>
                  </td>
                  <td>
                    {t('payout.second')} <strong>{times(d.payouts.single.second)}</strong>
                  </td>
                  <td>
                    {t('payout.third')} <strong>{times(d.payouts.single.third)}</strong>
                  </td>
                </tr>
                <tr>
                  <td>{t('bet.PAIR')}</td>
                  <td>
                    {t('payout.firstSecond')} <strong>{times(d.payouts.pair.firstSecond)}</strong>
                  </td>
                  <td>
                    {t('payout.firstThird')} <strong>{times(d.payouts.pair.firstThird)}</strong>
                  </td>
                  <td>
                    {t('payout.secondThird')} <strong>{times(d.payouts.pair.secondThird)}</strong>
                  </td>
                </tr>
                <tr>
                  <td>{t('bet.TRIPLE')}</td>
                  <td>
                    {t('payout.all')} <strong>{times(d.payouts.triple.all)}</strong>
                  </td>
                  <td colSpan={2}>
                    {d.payouts.triple.twoOfThreeEnabled ? (
                      <>
                        {t('payout.twoOfThree')} <strong>{times(d.payouts.triple.twoOfThree)}</strong>
                      </>
                    ) : (
                      <span className="muted">{t('payout.twoOfThreeOff')}</span>
                    )}
                  </td>
                </tr>
              </tbody>
            </table>
            <p className="hint">{d.status === 'DRAFT' ? t('drawForm.payoutsHint') : t('drawDetail.lockedHint')}</p>
          </div>
        </>
      )}
    </DrawTabs>
  );
}
