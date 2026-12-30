import { DEFAULT_SETTINGS } from '@lottery/rules-core';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '../../api/client';
import type { Draw, WatchBoard, WatchCombo } from '../../api/types';
import { Balls, Countdown, ErrorBox, Loading, Money, PageHeader, Status } from '../../components/common';
import { percentOf } from '../../lib/chart';
import { formatMoney } from '../../lib/money';
import { ballTone } from '../../lib/numbers';
import { formatTime } from '../../lib/time';
import { useResource } from '../../lib/use-resource';

/** How often the board reloads while the tab is visible. */
const REFRESH_MS = 5_000;
/** Combinations shown before "Show all". */
const TOP_COMBOS = 20;
/** The board's columns hold blocks of 20 numbers: 00–19, 20–39, 40–59, 60–79, 80–99. */
const BLOCK = 20;
/** Draws worth watching: on sale, or closed and waiting for results. */
const WATCHABLE: readonly Draw['status'][] = ['OPEN', 'CLOSED'];
const DRAW_KEY = 'watch.drawId';

/** Heat of a number against the most bet one: 0 (nothing) to 4 (the top fifth). */
function heat(stake: bigint, top: bigint): number {
  if (stake === 0n || top === 0n) return 0;
  const quarter = (stake * 4n) / top; // 0..4, in bigint: money never becomes a Number
  return quarter >= 3n ? 4 : quarter >= 2n ? 3 : quarter >= 1n ? 2 : 1;
}

function ComboList({ title, combos, testId }: { title: string; combos: readonly WatchCombo[]; testId: string }) {
  const { t } = useTranslation();
  const [all, setAll] = useState(false);
  const shown = all ? combos : combos.slice(0, TOP_COMBOS);
  const top = combos[0] ? BigInt(combos[0].stake) : 0n;
  return (
    <section className="card watch-combos" data-testid={testId}>
      <header className="watch-combos-head">
        <h2>{title}</h2>
        <span className="muted">{t('watch.combosCount', { count: combos.length })}</span>
      </header>
      {combos.length === 0 ? (
        <p className="muted">{t('watch.noCombos')}</p>
      ) : (
        <>
          <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  <th className="num">{t('results.srNo')}</th>
                  <th>{t('watch.combination')}</th>
                  <th className="num">{t('results.playsHeader')}</th>
                  <th className="money">{t('results.totalBet')}</th>
                  <th className="money">{t('watch.paysIfHit')}</th>
                </tr>
              </thead>
              <tbody>
                {shown.map((combo, i) => (
                  <tr key={combo.numbers.join('-')}>
                    <td className="num muted">{i + 1}</td>
                    <td>
                      <Balls numbers={combo.numbers} />
                    </td>
                    <td className="num">{combo.lines}</td>
                    <td className="money">
                      <span className="top-total">
                        <strong>
                          <Money value={combo.stake} />
                        </strong>
                        <span className="top-bar" aria-hidden="true">
                          <span style={{ width: percentOf(BigInt(combo.stake), top) }} />
                        </span>
                      </span>
                    </td>
                    <td className="money watch-risk">
                      <Money value={combo.ifHit} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {combos.length > TOP_COMBOS && (
            <button type="button" className="link" onClick={() => setAll((v) => !v)} aria-expanded={all}>
              {all ? t('results.showTop', { count: TOP_COMBOS }) : t('results.showAll', { count: combos.length })}
            </button>
          )}
        </>
      )}
    </section>
  );
}

/** The 5 × 20 board: every playable number with its quiniela stake (0 when nobody bet on it), hottest in gold. */
function NumberBoard({ board }: { board: WatchBoard }) {
  const { t } = useTranslation();
  const top = board.numbers.reduce((max, n) => (BigInt(n.stake) > max ? BigInt(n.stake) : max), 0n);
  const columns: (typeof board.numbers)[] = [];
  for (const n of board.numbers) {
    const col = Math.min(4, Math.floor(n.number / BLOCK));
    (columns[col] ??= []).push(n);
  }
  const digits = String(DEFAULT_SETTINGS.numberMax).length;
  return (
    <section className="card watch-board-card">
      <header className="watch-combos-head">
        <h2>{t('watch.numbersTitle')}</h2>
        <span className="watch-legend" aria-hidden="true">
          <span className="muted">{t('watch.legendLow')}</span>
          {[1, 2, 3, 4].map((h) => (
            <span key={h} className="watch-legend-swatch" data-heat={h} />
          ))}
          <span className="muted">{t('watch.legendHigh')}</span>
        </span>
      </header>
      <div className="watch-board" data-testid="watch-board">
        {columns.map((col, i) => (
          <ol key={i} className="watch-col">
            {col.map((n) => {
              const level = heat(BigInt(n.stake), top);
              return (
                <li
                  key={n.number}
                  className="watch-cell"
                  data-heat={level}
                  data-testid={`watch-n-${n.number}`}
                  title={level > 0 ? `${t('watch.playsCount', { count: n.lines })} · ${t('results.ifFirst')}: ${formatMoney(n.ifFirst)}` : undefined}
                >
                  <span className="ball" data-tone={ballTone(n.number)}>
                    {String(n.number).padStart(digits, '0')}
                  </span>
                  <span className="watch-amount">{formatMoney(n.stake)}</span>
                </li>
              );
            })}
          </ol>
        ))}
      </div>
    </section>
  );
}

/**
 * D88, the owner's watch screen: while a draw is open, how much is bet on every number across all
 * shops (5 columns of 20, 0 when nobody bet on it), then the palés and tripletas most bet first.
 * Reloads every few seconds while the tab is visible.
 */
export function Watch() {
  const { t, i18n } = useTranslation();
  const draws = useResource(() => api.get<{ draws: Draw[] }>('/api/draws'), 'watch-draws', { refreshMs: 60_000 });
  const watchable = (draws.data?.draws ?? []).filter((d) => WATCHABLE.includes(d.status)).sort((a, b) => a.cutoffAt.localeCompare(b.cutoffAt));
  const [chosen, setChosen] = useState<string | null>(() => sessionStorage.getItem(DRAW_KEY));
  const drawId = watchable.some((d) => d.id === chosen) ? chosen : (watchable.find((d) => d.status === 'OPEN') ?? watchable[0])?.id ?? null;
  const live = watchable.find((d) => d.id === drawId)?.status === 'OPEN';
  const board = useResource(
    () => (drawId ? api.get<WatchBoard>(`/api/draws/${drawId}/watch`) : Promise.resolve(null)),
    `watch|${drawId ?? ''}`,
    { refreshMs: live ? REFRESH_MS : undefined },
  );
  const data = board.data;
  const choose = (id: string) => {
    sessionStorage.setItem(DRAW_KEY, id);
    setChosen(id);
  };

  return (
    <>
      <PageHeader title={t('watch.title')} />
      <ErrorBox error={draws.error} />
      {draws.loading && !draws.data && <Loading />}
      {draws.data && watchable.length === 0 && <p className="card muted">{t('watch.noDraws')}</p>}
      {watchable.length > 0 && (
        <div className="card watch-bar">
          <label>
            {t('watch.draw')}
            <select value={drawId ?? ''} onChange={(e) => choose(e.target.value)} data-testid="watch-draw">
              {watchable.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.lottery.name} · {formatTime(d.drawAt, i18n.language)} · {t(`status.${d.status}`)}
                </option>
              ))}
            </select>
          </label>
          {data && (
            <>
              <span className="watch-stat">
                <span className="pnl-label">{t('results.totalSales')}</span>
                <strong data-testid="watch-sales">
                  <Money value={data.sales} />
                </strong>
              </span>
              <span className="watch-stat">
                <span className="pnl-label">{t('watch.tickets')}</span>
                <strong>{data.tickets}</strong>
              </span>
              <span className="watch-stat">
                <span className="pnl-label">{t('watch.status')}</span>
                <span>
                  <Status status={data.draw.status} />
                  {data.draw.status === 'OPEN' && (
                    <span className="muted watch-cutoff">
                      {' '}
                      {t('watch.closesIn')} <Countdown to={data.draw.cutoffAt} onZero={board.reload} />
                    </span>
                  )}
                </span>
              </span>
              <span className={`watch-live${live ? ' is-live' : ''}`} aria-live="off" data-testid="watch-updated">
                <span className="watch-dot" aria-hidden="true" />
                {live ? t('watch.live') : t('watch.paused')} · {t('watch.updated', { time: formatTime(data.serverNow, i18n.language, true) })}
              </span>
            </>
          )}
        </div>
      )}
      <ErrorBox error={board.error} />
      {drawId && board.loading && !data && <Loading />}
      {data && (
        <>
          <NumberBoard board={data} />
          <div className="watch-combo-grid">
            <ComboList title={t('watch.pairsTitle')} combos={data.pairs} testId="watch-pairs" />
            <ComboList title={t('watch.triplesTitle')} combos={data.triples} testId="watch-triples" />
          </div>
        </>
      )}
    </>
  );
}
