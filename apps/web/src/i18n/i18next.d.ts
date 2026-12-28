import 'i18next';
import type es from './locales/es.json';

// Makes t('some.key') a compile-time error when the key does not exist.
declare module 'i18next' {
  interface CustomTypeOptions {
    defaultNS: 'translation';
    resources: { translation: typeof es };
  }
}
