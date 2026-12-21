import type { LanguageSettings } from '@arrhub/contracts';
import type { Database } from '@arrhub/db';
import { defaultLanguageSettings } from '@arrhub/language';

/** The saved language settings, else the built-in defaults. */
export const readLanguageSettings = (database: Database): LanguageSettings =>
  database.settings.getLanguage() ?? defaultLanguageSettings;
