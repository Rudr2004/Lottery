import { useTranslation } from 'react-i18next';
import type { Language } from './api/types';
import { SUPPORTED_LANGUAGES } from './i18n';
import { useSession } from './session';

/**
 * Each language shown by its own name (not "ES"/"EN"), so a reader finds theirs whichever language
 * the screen is in now.
 */
const LANGUAGE_NAMES: Record<Language, string> = { en: 'English', es: 'Español' };

/** Language switch (C2). Logged in, the choice is saved for the user; on the login screen it is local. */
export function LanguageSwitch() {
  const { t, i18n } = useTranslation();
  const { setLanguage } = useSession();
  return (
    <div role="group" aria-label={t('language.label')} className="lang">
      {SUPPORTED_LANGUAGES.map((language: Language) => (
        <button key={language} type="button" lang={language} aria-pressed={i18n.resolvedLanguage === language} onClick={() => void setLanguage(language)}>
          {LANGUAGE_NAMES[language]}
        </button>
      ))}
    </div>
  );
}
