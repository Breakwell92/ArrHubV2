import { languageRoutes, LanguageSettingsSchema } from '@arrhub/contracts';
import { defineFeature } from '../../app/feature.js';
import { fail } from '../../app/problem.js';
import { grabJudgeOf } from '../search/orchestrator.js';
import { requestRecheck } from './recheck.js';
import { rejudgeRelease } from './rejudge.js';
import { reputationOf, reputationPage } from './reputation.js';
import { readLanguageSettings } from './settings.js';

/**
 * The default language preferences, and each title's own. Changing a preference never downloads
 * anything: a title with files gets a re-check only when asked. The reputation list is how often
 * release groups and indexers had the audio they claimed, with old outcomes faded.
 */
export default defineFeature((context) => {
  const { route, database, log } = context;
  // Built now, not in a request, as the orchestrator adds a hook. The attention feature, which
  // loads first, has usually built it already.
  const judge = grabJudgeOf(context);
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

  // For Needs attention and the verdict drawer: asks the AI judge again once it is back.
  route(languageRoutes.rejudgeRelease).handle(async ({ params }) => {
    const verdict = await rejudgeRelease(judge, database, params.releaseId);
    log.info({ releaseId: params.releaseId, aiPending: verdict.aiPending ?? false }, 're-judged');
    return verdict;
  });

  // The counts are faded to now, so they are not whole numbers.
  route(languageRoutes.reputation).handle(({ query }) =>
    reputationPage(reputationOf(database).list(), query),
  );
});
