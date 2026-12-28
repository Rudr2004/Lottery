import { useTranslation } from 'react-i18next';
import type { Language } from './api/types';
import { SUPPORTED_LANGUAGES } from './i18n';
import { useSession } from './session';

/** ES/EN switch (C2). Logged in, the choice is saved for the user; on the login screen it is local. */
export function LanguageSwitch() {
  const { t, i18n } = useTranslation();
  const { setLanguage } = useSession();
  return (
    <div role="group" aria-label={t('language.label')} className="lang">
      {SUPPORTED_LANGUAGES.map((language: Language) => (
        <button key={language} type="button" lang={language} aria-pressed={i18n.resolvedLanguage === language} onClick={() => void setLanguage(language)}>
          {language.toUpperCase()}
        </button>
      ))}
    </div>
  );
}
