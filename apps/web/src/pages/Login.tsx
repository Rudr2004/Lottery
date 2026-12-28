import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { ErrorBox } from '../components/common';
import { Logo } from '../components/Logo';
import { PasswordField } from '../components/PasswordField';
import { TicketShow } from '../components/TicketShow';
import { LanguageSwitch } from '../LanguageSwitch';
import { navigate } from '../lib/router';
import { useSession } from '../session';

/** C1: username and password. A wrong login gets one generic message; admin → Draws, seller → Sell. */
export function Login() {
  const { t } = useTranslation();
  const { login, businessName } = useSession();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<unknown>(undefined);
  const [busy, setBusy] = useState(false);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError(undefined);
    try {
      const user = await login(username, password);
      navigate(user.role === 'ADMIN' ? '/admin/draws' : '/sell');
    } catch (e) {
      setError(e);
      setPassword('');
    } finally {
      setBusy(false);
    }
  };

  return (
    <main className="login">
      <div className="login-lang">
        <LanguageSwitch />
      </div>
      <TicketShow />
      <div className="card">
        <div className="login-brand">
          <Logo size={72} />
          <h1>{businessName ?? t('app.title')}</h1>
          <p>{t('login.title')}</p>
        </div>
        <form onSubmit={(e) => void submit(e)}>
          <label>
            {t('login.username')}
            <input name="username" autoComplete="username" value={username} onChange={(e) => setUsername(e.target.value)} required autoFocus />
          </label>
          <PasswordField label={t('login.password')} name="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required />
          <ErrorBox error={error} />
          <button type="submit" className="primary" disabled={busy} title={busy ? t('common.working') : undefined}>
            {busy ? t('common.loading') : t('login.submit')}
          </button>
        </form>
      </div>
    </main>
  );
}
