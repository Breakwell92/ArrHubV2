import { languageRoutes, LanguageSettingsSchema } from '@arrhub/contracts';
import { defineFeature } from '../../app/feature.js';
import { fail } from '../../app/problem.js';
import { requestRecheck } from './recheck.js';
import { reputationOf, reputationPage } from './reputation.js';
import { readLanguageSettings } from './settings.js';

/**
 * The default language preferences, and each title's own. Changing a preference never downloads
 * anything: a title with files gets a re-check only when asked. The reputation list is how often
 * release groups and indexers had the audio they claimed, with old outcomes faded.
 */
export default defineFeature(({ route, database, log }) => {
  const titleOf = (titleId: Parameters<typeof database.titles.get>[0]) =>
    database.titles.get(titleId) ?? fail(404, 'No such title');

  route(languageRoutes.getSettings).handle(() => readLanguageSettings(database));

  route(languageRoutes.updateSettings).handle(({ body }) => {
    const next = LanguageSettingsSchema.parse({ ...readLanguageSettings(database), ...body });
    database.settings.setLanguage(next);
    return next;
  });

  // null clears the title's own preference, so it follows the default for its type.
  route(languageRoutes.setTitlePreference).handle(({ params, body }) => {
    titleOf(params.titleId);
    database.titles.update(params.titleId, { languagePreference: body.preference });
  });

  route(languageRoutes.recheckTitle).handle(({ params }) => {
    titleOf(params.titleId);
    if (database.files.listByTitle(params.titleId).length === 0) return;
    requestRecheck(database, params.titleId);
    log.info({ titleId: params.titleId }, 'language re-check requested');
  });

  // The counts are faded to now, so they are not whole numbers.
  route(languageRoutes.reputation).handle(({ query }) =>
    reputationPage(reputationOf(database).list(), query),
  );
});
