import { useEffect, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Loading } from './components/common';
import { Layout } from './components/Layout';
import { match, navigate, useRoute, type Route } from './lib/router';
import { Branches, Lotteries, Managers, Sellers } from './pages/admin/Directory';
import { DrawDetail } from './pages/admin/DrawDetail';
import { DrawForm } from './pages/admin/DrawForm';
import { Draws } from './pages/admin/Draws';
import { Limits } from './pages/admin/Limits';
import { DrawReport, ReportIndex } from './pages/admin/Report';
import { Results } from './pages/admin/Results';
import { Watch } from './pages/admin/Watch';
import { Winners } from './pages/admin/Winners';
import { DevComponents } from './pages/DevComponents';
import { Login } from './pages/Login';
import { Team } from './pages/manager/Team';
import { MySales } from './pages/seller/MySales';
import { Pay } from './pages/seller/Pay';
import { Sell } from './pages/seller/Sell';
import { TicketLookup, TicketPage } from './pages/TicketPage';
import { SessionProvider, useSession } from './session';
import type { Role } from './api/types';

type Page = (params: Record<string, string>) => ReactNode;

/** Every screen and who may open it (the server enforces the same permission matrix). */
const ROUTES: readonly [pattern: string, roles: readonly Role[], page: Page][] = [
  ['/admin/draws', ['ADMIN'], () => <Draws />],
  ['/admin/draws/new', ['ADMIN'], () => <DrawForm />],
  ['/admin/draws/:id', ['ADMIN'], (p) => <DrawDetail drawId={p.id!} key={p.id} />],
  ['/admin/draws/:id/edit', ['ADMIN'], (p) => <DrawForm drawId={p.id} key={p.id} />],
  ['/admin/draws/:id/limits', ['ADMIN'], (p) => <Limits drawId={p.id!} key={p.id} />],
  ['/admin/draws/:id/results', ['ADMIN'], (p) => <Results drawId={p.id!} key={p.id} />],
  ['/admin/draws/:id/winners', ['ADMIN'], (p) => <Winners drawId={p.id!} key={p.id} />],
  ['/admin/draws/:id/report', ['ADMIN'], (p) => <DrawReport drawId={p.id!} key={p.id} />],
  ['/admin/report', ['ADMIN'], () => <ReportIndex />],
  ['/admin/watch', ['ADMIN'], () => <Watch />],
  ['/admin/tickets', ['ADMIN'], () => <TicketLookup />],
  ['/admin/lotteries', ['ADMIN'], () => <Lotteries />],
  ['/admin/branches', ['ADMIN'], () => <Branches />],
  ['/admin/sellers', ['ADMIN'], () => <Sellers />],
  ['/admin/managers', ['ADMIN'], () => <Managers />],
  ['/team', ['MANAGER'], () => <Team />],
  ['/sell', ['SELLER'], () => <Sell />],
  ['/my-sales', ['SELLER'], () => <MySales />],
  ['/pay', ['SELLER'], () => <Pay />],
  ['/tickets/:code', ['ADMIN', 'SELLER', 'MANAGER'], (p) => <TicketPage code={p.code!} key={p.code} />],
];

function resolve(route: Route, role: Role): ReactNode | null {
  for (const [pattern, roles, page] of ROUTES) {
    const params = match(pattern, route);
    if (params && roles.includes(role)) return page(params);
  }
  return null;
}

function Screens() {
  const { user } = useSession();
  const route = useRoute();
  const home = user?.role === 'ADMIN' ? '/admin/draws' : user?.role === 'MANAGER' ? '/team' : '/sell';
  const page = user ? resolve(route, user.role) : null;

  useEffect(() => {
    if (user === null && route.path !== '/login') navigate('/login');
    else if (user && (route.path === '/login' || route.path === '/' || page === null)) navigate(home);
  }, [user, route.path, page, home]);

  if (user === undefined) return <Loading />;
  if (user === null) return <Login />;
  return <Layout>{page ?? <Loading />}</Layout>;
}

/** The component sheet is a development aid: only in `vite` dev builds, and without a session. */
function Root() {
  const route = useRoute();
  if (import.meta.env.DEV && route.path === '/dev/components') return <DevComponents />;
  return <Screens />;
}

function DocumentTitle() {
  const { t, i18n } = useTranslation();
  const { businessName } = useSession();
  useEffect(() => {
    document.documentElement.lang = i18n.resolvedLanguage ?? i18n.language;
    document.title = businessName ?? t('app.title');
  }, [i18n.resolvedLanguage, i18n.language, t, businessName]);
  return null;
}

export function App() {
  return (
    <SessionProvider>
      <DocumentTitle />
      <Root />
    </SessionProvider>
  );
}
