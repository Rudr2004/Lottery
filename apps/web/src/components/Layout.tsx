import { useEffect, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { serverNow } from '../api/client';
import { LanguageSwitch } from '../LanguageSwitch';
import { formatTime } from '../lib/time';
import { Monogram } from './common';
import { Logo } from './Logo';
import { Link, navigate, useRoute } from '../lib/router';
import { useSession, useUser } from '../session';

/** Line icons for the menu (24×24, stroke = currentColor). Decorative: the label names the link. */
const ICONS: Record<string, ReactNode> = {
  '/admin/draws': (
    <>
      <rect x="3" y="5" width="18" height="16" rx="2" />
      <path d="M3 10h18M8 3v4M16 3v4M8 14h3M8 17h6" />
    </>
  ),
  '/admin/report': <path d="M4 20V10M10 20V4M16 20v-7M22 20H2" />,
  '/admin/watch': (
    <>
      <path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z" />
      <circle cx="12" cy="12" r="3" />
    </>
  ),
  '/admin/tickets': (
    <>
      <circle cx="11" cy="11" r="7" />
      <path d="m20 20-4-4" />
    </>
  ),
  '/admin/lotteries': (
    <>
      <circle cx="12" cy="12" r="9" />
      <circle cx="12" cy="12" r="4" />
      <path d="M12 3v2M12 19v2M3 12h2M19 12h2" />
    </>
  ),
  '/admin/branches': <path d="M3 21h18M5 21V10M19 21V10M9 21v-6h6v6M2 10l10-6 10 6" />,
  '/admin/sellers': (
    <>
      <circle cx="9" cy="8" r="3.5" />
      <path d="M2.5 20c0-3.6 2.9-6 6.5-6s6.5 2.4 6.5 6M16 4.5a3.5 3.5 0 0 1 0 7M18 14c2.2.6 3.5 2.8 3.5 6" />
    </>
  ),
  '/admin/managers': (
    <>
      <circle cx="12" cy="7" r="3.5" />
      <path d="M5 21c0-3.9 3.1-7 7-7s7 3.1 7 7M12 14l-1.5 3 1.5 4 1.5-4z" />
    </>
  ),
  '/team': (
    <>
      <circle cx="12" cy="7" r="3" />
      <circle cx="5" cy="10" r="2.2" />
      <circle cx="19" cy="10" r="2.2" />
      <path d="M7 20c0-2.8 2.2-5 5-5s5 2.2 5 5M1.5 19c0-2 1.6-3.6 3.5-3.6M22.5 19c0-2-1.6-3.6-3.5-3.6" />
    </>
  ),
  '/sell': (
    <>
      <path d="M5 3h14v18l-2.5-1.5L14 21l-2-1.5L10 21l-2.5-1.5L5 21z" />
      <path d="M9 8h6M9 12h6M9 16h3" />
    </>
  ),
  '/my-sales': (
    <>
      <path d="M8 6h13M8 12h13M8 18h13" />
      <circle cx="4" cy="6" r="1" />
      <circle cx="4" cy="12" r="1" />
      <circle cx="4" cy="18" r="1" />
    </>
  ),
  '/pay': (
    <>
      <rect x="2" y="6" width="20" height="13" rx="2" />
      <circle cx="12" cy="12.5" r="2.5" />
      <path d="M6 9.5v.01M18 15.5v.01" />
    </>
  ),
};

/** The current Santo Domingo time, so nobody mistakes it for their own clock (all times in the app are Santo Domingo time). */
function SantoDomingoClock() {
  const { t, i18n } = useTranslation();
  const [now, setNow] = useState(serverNow);
  useEffect(() => {
    const id = setInterval(() => setNow(serverNow()), 15_000);
    return () => clearInterval(id);
  }, []);
  return (
    <p className="clock" data-testid="sd-clock">
      {t('schedule.clock')} <strong>{formatTime(new Date(now).toISOString(), i18n.language)}</strong>
    </p>
  );
}

/**
 * C2: sidebar with the logo, business name, the role's menu and the account (name, role, branch,
 * logout); a top bar over the page with the Santo Domingo clock and the ES/EN switch.
 */
export function Layout({ children }: { children: ReactNode }) {
  const { t } = useTranslation();
  const user = useUser();
  const { logout, businessName } = useSession();
  const route = useRoute();
  const name = businessName ?? t('app.title');

  const menu =
    user.role === 'ADMIN'
      ? [
          ['/admin/draws', t('nav.draws')],
          ['/admin/watch', t('nav.watch')],
          ['/admin/report', t('nav.report')],
          ['/admin/tickets', t('nav.ticketLookup')],
          ['/admin/lotteries', t('nav.lotteries')],
          ['/admin/branches', t('nav.branches')],
          ['/admin/sellers', t('nav.sellers')],
          ['/admin/managers', t('nav.managers')],
        ]
      : user.role === 'MANAGER'
        ? [['/team', t('nav.team')]]
        : [
          ['/sell', t('nav.sell')],
          ['/my-sales', t('nav.mySales')],
          ['/pay', t('nav.pay')],
        ];

  // A ticket page belongs to the section it is reached from: lookup for admins, Sell for sellers.
  const ticketHome = user.role === 'ADMIN' ? '/admin/tickets' : user.role === 'MANAGER' ? '/team' : '/sell';
  return (
    <div className="shell">
      <header className="sidebar">
        <div className="brand">
          <Logo size={44} />
          <strong>{name}</strong>
          {user.branch && <p className="branch">{user.branch.name}</p>}
        </div>
        <nav className="nav" aria-label={t('nav.label')}>
          {menu.map(([to, label]) => (
            <Link key={to} to={to!} aria-current={route.path.startsWith(to!) || (to === ticketHome && route.path.startsWith('/tickets/')) ? 'page' : undefined}>
              <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
                {ICONS[to!]}
              </svg>
              <span>{label}</span>
            </Link>
          ))}
        </nav>
        <div className="account">
          <div className="who-row">
            <Monogram name={user.displayName} />
            <span className="who" data-testid="who">
              <span className="who-name" title={user.displayName}>
                {user.displayName}
              </span>
              {user.displayName !== t(`role.${user.role}`) && (
                <>
                  <span className="who-sep">{' · '}</span>
                  <span className={`who-role who-role-${user.role.toLowerCase()}`}>{t(`role.${user.role}`)}</span>
                </>
              )}
              {user.branch && (
                <>
                  <span className="who-sep">{' · '}</span>
                  <span className="who-branch" title={user.branch.name}>
                    {user.branch.name}
                  </span>
                </>
              )}
            </span>
          </div>
          <div className="account-actions">
            <button
              type="button"
              className="ghost logout"
              onClick={() => {
                void logout().then(() => navigate('/login'));
              }}
            >
              <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
                <path d="M15 3h4a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-4M10 17l5-5-5-5M15 12H3" />
              </svg>
              {t('nav.logout')}
            </button>
          </div>
        </div>
      </header>
      <div className="workspace">
        <div className="topbar">
          <SantoDomingoClock />
          <LanguageSwitch />
        </div>
        <main>{children}</main>
      </div>
    </div>
  );
}
