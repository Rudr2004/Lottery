import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '../../api/client';
import type { Branch, Lottery, Manager, Seller } from '../../api/types';
import { ErrorBox, Loading, Monogram, Notice } from '../../components/common';
import { PasswordField } from '../../components/PasswordField';
import { useResource } from '../../lib/use-resource';

/** Shared form state: submit, show the server's message on refusal, reload on success. */
function useSubmit(after: () => void) {
  const [error, setError] = useState<unknown>(undefined);
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  const run = async (action: () => Promise<unknown>) => {
    setBusy(true);
    setError(undefined);
    setSaved(false);
    try {
      await action();
      setSaved(true);
      after();
      return true;
    } catch (e) {
      setError(e);
      return false;
    } finally {
      setBusy(false);
    }
  };
  return { error, busy, saved, run };
}

/** A1: lotteries. */
export function Lotteries() {
  const { t } = useTranslation();
  const [tick, setTick] = useState(0);
  const list = useResource(() => api.get<{ lotteries: Lottery[] }>('/api/lotteries'), String(tick));
  const [name, setName] = useState('');
  const form = useSubmit(() => setTick((n) => n + 1));
  const submit = (e: FormEvent) => {
    e.preventDefault();
    void form.run(() => api.post('/api/lotteries', { name })).then((ok) => ok && setName(''));
  };
  return (
    <section>
      <header className="page-hero">
        <h1>{t('lotteries.title')}</h1>
      </header>
      <form onSubmit={submit} className="card inline">
        <label>
          {t('lotteries.name')}
          <input name="name" value={name} onChange={(e) => setName(e.target.value)} required />
        </label>
        <button type="submit" className="primary" disabled={form.busy} title={form.busy ? t('common.working') : undefined}>
          {t('common.add')}
        </button>
      </form>
      {form.saved && <Notice>{t('common.saved')}</Notice>}
      <ErrorBox error={form.error ?? list.error} />
      {list.loading && !list.data && <Loading />}
      {list.data && (
        <table>
          <thead>
            <tr>
              <th>{t('lotteries.name')}</th>
            </tr>
          </thead>
          <tbody>
            {list.data.lotteries.map((l) => (
              <tr key={l.id}>
                <td>
                  <span className="with-mono">
                    <Monogram name={l.name} />
                    <span>{l.name}</span>
                  </span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}

/** A4: branches. */
export function Branches() {
  const { t } = useTranslation();
  const [tick, setTick] = useState(0);
  const list = useResource(() => api.get<{ branches: Branch[] }>('/api/branches'), String(tick));
  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const form = useSubmit(() => setTick((n) => n + 1));
  const submit = (e: FormEvent) => {
    e.preventDefault();
    void form.run(() => api.post('/api/branches', { code, name })).then((ok) => {
      if (ok) {
        setCode('');
        setName('');
      }
    });
  };
  return (
    <section>
      <header className="page-hero">
        <h1>{t('branches.title')}</h1>
      </header>
      <form onSubmit={submit} className="card inline">
        <label>
          {t('branches.code')}
          <input name="code" className="short" value={code} onChange={(e) => setCode(e.target.value)} required />
        </label>
        <label>
          {t('branches.name')}
          <input name="name" value={name} onChange={(e) => setName(e.target.value)} required />
        </label>
        <button type="submit" className="primary" disabled={form.busy} title={form.busy ? t('common.working') : undefined}>
          {t('common.add')}
        </button>
      </form>
      {form.saved && <Notice>{t('common.saved')}</Notice>}
      <ErrorBox error={form.error ?? list.error} />
      <table>
        <thead>
          <tr>
            <th>{t('branches.code')}</th>
            <th>{t('branches.name')}</th>
          </tr>
        </thead>
        <tbody>
          {list.data?.branches.map((b) => (
            <tr key={b.id}>
              <td>
                <span className="code-chip">{b.code}</span>
              </td>
              <td>
                <span className="with-mono">
                  <Monogram name={b.name} />
                  <span>{b.name}</span>
                </span>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

/** 1000 basis points → "10", 250 → "2.5", 1234 → "12.34". */
export function bpToPercent(bp: number): string {
  const whole = Math.trunc(bp / 100);
  const rest = bp % 100;
  return rest === 0 ? String(whole) : `${whole}.${String(rest).padStart(2, '0').replace(/0$/, '')}`;
}

/** "10" / "2.5" / "12.34" → basis points; null if not a percentage from 0 to 100 with at most two decimals. */
export function percentToBp(text: string): number | null {
  const m = /^(\d{1,3})(?:[.,](\d{1,2}))?$/.exec(text.trim().replace(/%$/, '').trim());
  if (!m) return null;
  const bp = Number(m[1]) * 100 + Number((m[2] ?? '').padEnd(2, '0') || '0');
  return bp <= 10_000 ? bp : null;
}

/** A5: sellers; activate / deactivate (a deactivated seller cannot log in or sell). */
export function Sellers() {
  const { t } = useTranslation();
  const [tick, setTick] = useState(0);
  const list = useResource(() => api.get<{ sellers: Seller[] }>('/api/sellers'), String(tick));
  const branches = useResource(() => api.get<{ branches: Branch[] }>('/api/branches'), 'branches');
  const managers = useResource(() => api.get<{ managers: Manager[] }>('/api/managers'), 'managers');
  const [draft, setDraft] = useState({ username: '', displayName: '', password: '', branchId: '', commission: '0', managerId: '' });
  const form = useSubmit(() => setTick((n) => n + 1));
  const branchId = draft.branchId || branches.data?.branches[0]?.id || '';
  const draftBp = percentToBp(draft.commission || '0');

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const { commission: _c, managerId, ...rest } = draft;
    void form
      .run(() => api.post('/api/sellers', { ...rest, branchId, commissionBp: draftBp ?? 0, managerId: managerId || null }))
      .then((ok) => ok && setDraft({ username: '', displayName: '', password: '', branchId, commission: '0', managerId: '' }));
  };
  const toggle = (seller: Seller) => void form.run(() => api.patch(`/api/sellers/${seller.id}`, { active: !seller.active }));
  const setManager = (seller: Seller, managerId: string) => void form.run(() => api.patch(`/api/sellers/${seller.id}`, { managerId: managerId || null }));
  const setCommission = (seller: Seller, text: string) => {
    const bp = percentToBp(text);
    if (bp === null || bp === seller.commissionBp) return;
    void form.run(() => api.patch(`/api/sellers/${seller.id}`, { commissionBp: bp }));
  };
  const managerList = managers.data?.managers ?? [];

  return (
    <section>
      <header className="page-hero">
        <h1>{t('sellers.title')}</h1>
      </header>
      <form onSubmit={submit} className="card form-grid">
        <div className="row">
          <label>
            {t('sellers.displayName')}
            <input name="displayName" value={draft.displayName} onChange={(e) => setDraft({ ...draft, displayName: e.target.value })} required />
          </label>
          <label>
            {t('sellers.username')}
            <input name="username" value={draft.username} onChange={(e) => setDraft({ ...draft, username: e.target.value })} required autoComplete="off" />
          </label>
          <PasswordField
            label={t('sellers.password')}
            name="password"
            value={draft.password}
            onChange={(e) => setDraft({ ...draft, password: e.target.value })}
            required
            minLength={8}
            autoComplete="new-password"
          />
          <label>
            {t('sellers.branch')}
            <select name="branchId" value={branchId} onChange={(e) => setDraft({ ...draft, branchId: e.target.value })}>
              {branches.data?.branches.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.code} — {b.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            {t('sellers.commission')} (%)
            <input
              name="commission"
              className="short"
              inputMode="decimal"
              value={draft.commission}
              onChange={(e) => setDraft({ ...draft, commission: e.target.value })}
              aria-invalid={draftBp === null}
            />
          </label>
          {managerList.length > 0 && (
            <label>
              {t('sellers.manager')}
              <select name="managerId" value={draft.managerId} onChange={(e) => setDraft({ ...draft, managerId: e.target.value })}>
                <option value="">{t('sellers.noManager')}</option>
                {managerList.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.displayName}
                  </option>
                ))}
              </select>
            </label>
          )}
        </div>
        <p className="hint">
          {t('sellers.passwordHint')} {t('sellers.commissionHint')}
        </p>
        <button type="submit" className="primary" disabled={form.busy || draftBp === null} title={form.busy ? t('common.working') : undefined}>
          {t('common.add')}
        </button>
      </form>
      {form.saved && <Notice>{t('common.saved')}</Notice>}
      <ErrorBox error={form.error ?? list.error} />
      <table>
        <thead>
          <tr>
            <th>{t('sellers.displayName')}</th>
            <th>{t('sellers.username')}</th>
            <th>{t('sellers.branch')}</th>
            <th>{t('sellers.commission')}</th>
            <th>{t('sellers.manager')}</th>
            <th>{t('sellers.status')}</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {list.data?.sellers.map((s) => (
            <tr key={s.id}>
              <td>
                <span className="with-mono">
                  <Monogram name={s.displayName} />
                  <span>{s.displayName}</span>
                </span>
              </td>
              <td>{s.username}</td>
              <td>{s.branchName}</td>
              <td>
                <span className="percent-input">
                  <input
                    key={`${s.id}-${s.commissionBp}`}
                    aria-label={`${t('sellers.commission')} ${s.displayName}`}
                    className="short"
                    inputMode="decimal"
                    defaultValue={bpToPercent(s.commissionBp)}
                    onBlur={(e) => setCommission(s, e.target.value)}
                    onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
                    disabled={form.busy}
                  />
                  %
                </span>
              </td>
              <td>
                {managerList.length === 0 ? (
                  <span className="muted">{s.managerName ?? '—'}</span>
                ) : (
                  <select aria-label={`${t('sellers.manager')} ${s.displayName}`} value={s.managerId ?? ''} onChange={(e) => setManager(s, e.target.value)} disabled={form.busy}>
                    <option value="">{t('sellers.noManager')}</option>
                    {managerList.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.displayName}
                      </option>
                    ))}
                  </select>
                )}
              </td>
              <td>
                <span className={`status ${s.active ? 'status-open' : 'status-draft'}`}>{s.active ? t('sellers.active') : t('sellers.inactive')}</span>
              </td>
              <td>
                <button type="button" className={s.active ? 'danger-outline' : undefined} onClick={() => toggle(s)} disabled={form.busy} title={form.busy ? t('common.working') : undefined}>
                  {s.active ? t('sellers.deactivate') : t('sellers.activate')}
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

/** C-12: managers, each in charge of a group of sellers (assigned on the Sellers screen). */
export function Managers() {
  const { t } = useTranslation();
  const [tick, setTick] = useState(0);
  const list = useResource(() => api.get<{ managers: Manager[] }>('/api/managers'), String(tick));
  const [draft, setDraft] = useState({ username: '', displayName: '', password: '' });
  const form = useSubmit(() => setTick((n) => n + 1));

  const submit = (e: FormEvent) => {
    e.preventDefault();
    void form.run(() => api.post('/api/managers', draft)).then((ok) => ok && setDraft({ username: '', displayName: '', password: '' }));
  };
  const toggle = (m: Manager) => void form.run(() => api.patch(`/api/managers/${m.id}`, { active: !m.active }));

  return (
    <section>
      <header className="page-hero">
        <h1>{t('managers.title')}</h1>
        <p className="hint">{t('managers.hint')}</p>
      </header>
      <form onSubmit={submit} className="card form-grid">
        <div className="row">
          <label>
            {t('sellers.displayName')}
            <input name="displayName" value={draft.displayName} onChange={(e) => setDraft({ ...draft, displayName: e.target.value })} required />
          </label>
          <label>
            {t('sellers.username')}
            <input name="username" value={draft.username} onChange={(e) => setDraft({ ...draft, username: e.target.value })} required autoComplete="off" />
          </label>
          <PasswordField
            label={t('sellers.password')}
            name="password"
            value={draft.password}
            onChange={(e) => setDraft({ ...draft, password: e.target.value })}
            required
            minLength={8}
            autoComplete="new-password"
          />
        </div>
        <p className="hint">{t('sellers.passwordHint')}</p>
        <button type="submit" className="primary" disabled={form.busy} title={form.busy ? t('common.working') : undefined}>
          {t('common.add')}
        </button>
      </form>
      {form.saved && <Notice>{t('common.saved')}</Notice>}
      <ErrorBox error={form.error ?? list.error} />
      {list.data && list.data.managers.length === 0 ? (
        <p className="muted">{t('managers.none')}</p>
      ) : (
        <table>
          <thead>
            <tr>
              <th>{t('sellers.displayName')}</th>
              <th>{t('sellers.username')}</th>
              <th>{t('nav.sellers')}</th>
              <th>{t('sellers.status')}</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {list.data?.managers.map((m) => (
              <tr key={m.id}>
                <td>
                  <span className="with-mono">
                    <Monogram name={m.displayName} />
                    <span>{m.displayName}</span>
                  </span>
                </td>
                <td>{m.username}</td>
                <td>{t('managers.sellers', { count: m.sellers })}</td>
                <td>
                  <span className={`status ${m.active ? 'status-open' : 'status-draft'}`}>{m.active ? t('sellers.active') : t('sellers.inactive')}</span>
                </td>
                <td>
                  <button type="button" className={m.active ? 'danger-outline' : undefined} onClick={() => toggle(m)} disabled={form.busy} title={form.busy ? t('common.working') : undefined}>
                    {m.active ? t('sellers.deactivate') : t('sellers.activate')}
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}
