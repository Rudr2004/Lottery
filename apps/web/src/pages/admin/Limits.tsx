import type { ErrorCode } from '@lottery/rules-core';
import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '../../api/client';
import type { BetType, LimitUsage } from '../../api/types';
import { BetTypeName, ErrorBox, Loading, Money, Notice, Numbers, Progress, ProgressBar } from '../../components/common';
import { codeText } from '../../lib/errors';
import { centavosToPesosInput, moneyUnitLabel, pesosInputToCentavos } from '../../lib/money';
import { useResource } from '../../lib/use-resource';
import { parseNumbers } from '../../lib/numbers';
import { DrawTabs } from './DrawDetail';

const BET_BY_COUNT: Record<number, BetType> = { 1: 'SINGLE', 2: 'PAIR', 3: 'TRIPLE' };
type SortKey = 'percent' | 'key';

/**
 * A3: usage per number (limit, sold, available, % used; sortable), per-number override, default
 * per bet type, draw total. Raising is always allowed while open; lowering below what is sold is
 * refused by the server (LIMIT_BELOW_CONSUMED) and shown with the amount sold.
 */
export function Limits({ drawId }: { drawId: string }) {
  const { t } = useTranslation();
  const [tick, setTick] = useState(0);
  const usage = useResource(() => api.get<LimitUsage>(`/api/draws/${drawId}/limits`), `${drawId}|${tick}`, { refreshMs: 10_000 });
  const [sort, setSort] = useState<SortKey>('percent');
  const [error, setError] = useState<unknown>(undefined);
  const [problem, setProblem] = useState<ErrorCode | null>(null); // a code, translated on render (follows language switches)
  const [saved, setSaved] = useState(false);
  const [keyNumbers, setKeyNumbers] = useState('');
  const [keyLimit, setKeyLimit] = useState('');
  const [defaults, setDefaults] = useState<Partial<Record<BetType, string>>>({});
  const [total, setTotal] = useState<string | null>(null);

  const save = async (url: string, limitText: string) => {
    setError(undefined);
    setProblem(null);
    setSaved(false);
    const limit = pesosInputToCentavos(limitText);
    if (limit === null) {
      setProblem('INVALID_LIMIT');
      return false;
    }
    try {
      await api.put(url, url.endsWith('/keys') ? { ...keyBody(), limit } : { limit });
      setSaved(true);
      setTick((n) => n + 1);
      return true;
    } catch (e) {
      setError(e);
      return false;
    }
  };
  const keyBody = () => {
    const numbers = parseNumbers(keyNumbers) ?? [];
    return { betType: BET_BY_COUNT[numbers.length] ?? 'SINGLE', numbers };
  };

  const submitKey = async (event: FormEvent) => {
    event.preventDefault();
    const numbers = parseNumbers(keyNumbers);
    if (!numbers || !BET_BY_COUNT[numbers.length]) {
      setProblem('INVALID_NUMBER');
      return;
    }
    if (await save(`/api/draws/${drawId}/limits/keys`, keyLimit)) {
      setKeyNumbers('');
      setKeyLimit('');
    }
  };

  const data = usage.data;
  const editable = data?.status === 'DRAFT' || data?.status === 'OPEN';
  const keys = [...(data?.keys ?? [])].sort((a, b) => (sort === 'percent' ? b.percentUsed - a.percentUsed || (a.keyId < b.keyId ? -1 : 1) : a.keyId < b.keyId ? -1 : 1));

  return (
    <DrawTabs drawId={drawId} onChanged={() => setTick((n) => n + 1)}>
      {usage.loading && !data && <Loading />}
      <ErrorBox error={usage.error} />
      {saved && <Notice>{t('limits.saved')}</Notice>}
      {problem && (
        <p role="alert" className="error">
          {codeText(t, problem)}
        </p>
      )}
      <ErrorBox error={error} />
      {data && (
        <>
          <div className="card">
            <h2>{t('limits.drawTotal')}</h2>
            <p data-testid="total-usage">
              <Money value={data.total.consumed} /> / <Money value={data.total.limit} /> · {t('limits.available')} <Money value={data.total.available} />
            </p>
            <Progress consumed={data.total.consumed} limit={data.total.limit} label={t('limits.drawTotal')} />
            {editable && (
              <form
                className="inline"
                onSubmit={(e) => {
                  e.preventDefault();
                  void save(`/api/draws/${drawId}/limits/total`, total ?? centavosToPesosInput(data.total.limit)).then((ok) => ok && setTotal(null));
                }}
              >
                <label>
                  {t('limits.newLimit', { unit: moneyUnitLabel() })}
                  <span className="prefix">
                    {moneyUnitLabel()} <input name="totalLimit" className="short" inputMode="numeric" value={total ?? centavosToPesosInput(data.total.limit)} onChange={(e) => setTotal(e.target.value)} />
                  </span>
                </label>
                <button type="submit">{t('common.save')}</button>
              </form>
            )}
          </div>

          <div className="card">
            <h2>{t('limits.defaults')}</h2>
            <p className="hint">{t('limits.defaultsHint')}</p>
            {!editable && <p className="hint">{t('limits.readOnly')}</p>}
            <div className="limit-defaults">
              {(['SINGLE', 'PAIR', 'TRIPLE'] as const).map((bt) => (
                <form
                  key={bt}
                  className="inline"
                  onSubmit={(e) => {
                    e.preventDefault();
                    void save(`/api/draws/${drawId}/limits/defaults/${bt}`, defaults[bt] ?? centavosToPesosInput(data.defaultLimits[bt])).then(
                      (ok) => ok && setDefaults({ ...defaults, [bt]: undefined }),
                    );
                  }}
                >
                  <label>
                    <BetTypeName betType={bt} />
                    <span className="prefix">
                      {moneyUnitLabel()}{' '}
                      <input
                        name={`default-${bt}`}
                        className="short"
                        inputMode="numeric"
                        disabled={!editable}
                        value={defaults[bt] ?? centavosToPesosInput(data.defaultLimits[bt])}
                        onChange={(e) => setDefaults({ ...defaults, [bt]: e.target.value })}
                      />
                    </span>
                  </label>
                  {editable && <button type="submit">{t('common.save')}</button>}
                </form>
              ))}
            </div>
          </div>

          {editable && (
            <div className="card">
              <h2>{t('limits.override')}</h2>
              <form className="inline" onSubmit={(e) => void submitKey(e)}>
                <label>
                  {t('sell.numbers')}
                  <input name="keyNumbers" value={keyNumbers} onChange={(e) => setKeyNumbers(e.target.value)} placeholder="27 · 27 45 · 1 2 3" autoComplete="off" />
                </label>
                <label>
                  {t('limits.newLimit', { unit: moneyUnitLabel() })}
                  <span className="prefix">
                    {moneyUnitLabel()} <input name="keyLimit" className="short" inputMode="numeric" value={keyLimit} onChange={(e) => setKeyLimit(e.target.value)} />
                  </span>
                </label>
                <button type="submit">{t('common.save')}</button>
              </form>
            </div>
          )}

          <h2>{t('limits.usage')}</h2>
          {keys.length === 0 ? (
            <p className="muted">{t('limits.noSales')}</p>
          ) : (
            <table data-testid="usage-table">
              <thead>
                <tr>
                  <th>
                    <button type="button" className="link" onClick={() => setSort('key')} aria-pressed={sort === 'key'}>
                      {t('limits.number')}
                    </button>
                  </th>
                  <th className="num">{t('limits.limit')}</th>
                  <th className="num">{t('limits.sold')}</th>
                  <th className="num">{t('limits.available')}</th>
                  <th className="num">
                    <button type="button" className="link" onClick={() => setSort('percent')} aria-pressed={sort === 'percent'}>
                      {t('limits.percentUsed')}
                    </button>
                  </th>
                </tr>
              </thead>
              <tbody>
                {keys.map((k) => (
                  <tr key={k.keyId} className={k.percentUsed >= 100 ? 'full' : k.percentUsed >= 80 ? 'warn' : undefined}>
                    <td>
                      <BetTypeName betType={k.betType} /> <Numbers numbers={k.numbers} />
                      {k.isOverride && <span className="tag">{t('limits.overrideTag')}</span>}
                    </td>
                    <td className="num">
                      <Money value={k.limit} />
                    </td>
                    <td className="num">
                      <Money value={k.consumed} />
                    </td>
                    <td className="num">
                      <Money value={k.available} />
                    </td>
                    <td className="num">
                      {k.percentUsed}%
                      <ProgressBar percent={k.percentUsed} label={t('limits.percentUsed')} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </>
      )}
    </DrawTabs>
  );
}
