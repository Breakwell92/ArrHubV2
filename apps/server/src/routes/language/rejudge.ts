import type {
  CallOptions,
  LanguageStageRelease,
  LanguageVerdict,
  Release,
  ReleaseId,
} from '@arrhub/contracts';
import type { Database } from '@arrhub/db';
import { effectivePreference } from '@arrhub/language';
import type { JudgeContext } from '@arrhub/language';
import { fail } from '../../app/problem.js';
import { readLanguageSettings } from './settings.js';

/** `LanguagePipeline` fits: the grab's, so the judge gets what the earlier stages found. */
export interface ReleaseJudge {
  judge(
    release: LanguageStageRelease,
    context: JudgeContext,
    options?: CallOptions,
  ): Promise<LanguageVerdict | undefined>;
}

/**
 * Asks the AI judge again about a release whose verdict waits on it. The pipeline runs only the
 * judge for such a verdict, so nothing else is fetched. Any other verdict is final, and is returned
 * as it is. While the AI is still out of reach, the verdict stays pending.
 */
export const rejudgeRelease = async (
  judge: ReleaseJudge,
  database: Database,
  releaseId: ReleaseId,
  options?: CallOptions,
): Promise<LanguageVerdict> => {
  const release = database.releases.get(releaseId) ?? fail(404, 'No such release');
  const stored =
    database.releases.getVerdict(releaseId) ?? fail(404, 'This release has not been judged yet');
  if (!stored.aiPending) return stored;
  const title = release.titleId && database.titles.get(release.titleId);
  if (!title)
    return fail(409, 'The release belongs to no title, so its language preference is unknown');
  const shown: Partial<Release> = { ...release };
  delete shown.downloadUrl;
  const context: JudgeContext = {
    // Stages must keep this from any model, as it can come from TMDB.
    title: {
      mediaType: title.mediaType,
      title: title.title,
      ...(title.originalTitle !== undefined && { originalTitle: title.originalTitle }),
      ...(title.year !== undefined && { year: title.year }),
      ...(title.originalLanguage !== undefined && { originalLanguage: title.originalLanguage }),
    },
    preference: effectivePreference(title, readLanguageSettings(database)),
    indexer: { categories: release.categories, attributes: release.attributes },
  };
  return (await judge.judge(shown as LanguageStageRelease, context, options)) ?? stored;
};
