import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { api, setUnauthenticatedHandler } from './api/client';
import type { Language, User } from './api/types';
import { setMoneyUnit } from './lib/money';

interface Session {
  /** undefined while the first /api/me is in flight; null when logged out. */
  readonly user: User | null | undefined;
  readonly login: (username: string, password: string) => Promise<User>;
  readonly logout: () => Promise<void>;
  /** C2: changes the UI language and saves it for this user. */
  readonly setLanguage: (language: Language) => Promise<void>;
  /** BUSINESS_NAME from the server (public /api/health); null until it has loaded. */
  readonly businessName: string | null;
}

const SessionContext = createContext<Session | null>(null);

export function SessionProvider({ children }: { children: ReactNode }) {
  const { i18n } = useTranslation();
  const [user, setUser] = useState<User | null | undefined>(undefined);
  const [businessName, setBusinessName] = useState<string | null>(null);

  const adopt = useCallback(
    (next: User | null) => {
      setUser(next);
      if (next) void i18n.changeLanguage(next.language);
    },
    [i18n],
  );

  useEffect(() => {
    setUnauthenticatedHandler(() => setUser(null));
    api.get<{ business?: { name?: string; unit?: string } }>('/api/health').then(
      (health) => {
        // MONEY_UNIT: amounts in points instead of pesos, everywhere (screens and prints).
        setMoneyUnit(health.business?.unit === 'POINTS' ? 'POINTS' : 'PESOS');
        setBusinessName(health.business?.name ?? null);
      },
      () => setBusinessName(null),
    );
    api.get<{ user: User }>('/api/me').then(
      ({ user: me }) => adopt(me),
      () => adopt(null),
    );
  }, [adopt]);

  const login = useCallback(
    async (username: string, password: string) => {
      const { user: me } = await api.post<{ user: User }>('/api/auth/login', { username, password });
      adopt(me);
      return me;
    },
    [adopt],
  );

  const logout = useCallback(async () => {
    try {
      await api.post('/api/auth/logout');
    } finally {
      setUser(null);
    }
  }, []);

  const setLanguage = useCallback(
    async (language: Language) => {
      // Save first, then re-render: a reload or navigation right after the click must not lose the choice.
      const saving = user ? api.put('/api/me/language', { language }) : null;
      await i18n.changeLanguage(language);
      if (user && saving) {
        await saving;
        setUser({ ...user, language });
      }
    },
    [i18n, user],
  );

  const value = useMemo(() => ({ user, login, logout, setLanguage, businessName }), [user, login, logout, setLanguage, businessName]);
  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}

export function useSession(): Session {
  const session = useContext(SessionContext);
  if (!session) throw new Error('useSession outside SessionProvider');
  return session;
}

/** The logged-in user (inside the authenticated part of the app). */
export function useUser(): User {
  const { user } = useSession();
  if (!user) throw new Error('useUser without a logged-in user');
  return user;
}
