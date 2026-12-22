import { problemTypes } from '@arrhub/contracts';
import type { CallOptions, CheckResult } from '@arrhub/contracts';
import { AiPick, tasteFromStore } from '@arrhub/ai';
import { searchAll } from '@arrhub/indexers';
import {
  AiJudgeStage,
  IndexerMetadataStage,
  ReleaseNameStage,
  TorrentFileListStage,
} from '@arrhub/language';
import type { LanguagePipeline } from '@arrhub/language';
import type { AiClient } from '@arrhub/contracts';
import { preferAnimeIndexers } from '@arrhub/media-anime';
import { withPlatformCategories } from '@arrhub/media-games';
import {
  LanguageGate,
  languagePipelines,
  OrchestratorError,
  SearchOrchestrator,
} from '@arrhub/search';
import type { PickStep } from '@arrhub/search';
import type { FeatureContext } from '../../app/feature.js';
import type { Job } from '../../jobs/jobs.js';
import { fail } from '../../app/problem.js';
import { defaultCategories } from '../download-client/settings.js';
import { reputationOf } from '../language/reputation.js';
import { readLanguageSettings } from '../language/settings.js';
import { gameDetailsOf, withGameDetailsIn } from '../library/games/details.js';

const instances = new WeakMap<FeatureContext['registry'], SearchOrchestrator>();
const judges = new WeakMap<FeatureContext['registry'], LanguagePipeline>();

/** How long a passed VPN check lets the file list stage reach the download client. */
const vpnPassLastsMs = 60_000;
/** How often torrents the file list stage left behind are removed. Also once at startup. */
export const fileListSweepEveryMs = 5 * 60_000;
export const fileListSweepJob = 'language.file-list-sweep';

/**
 * The one orchestrator of a server, shared by the search and grab features. `pick` is for tests:
 * by default it is the AI pick, which falls back to the top rule score when no AI answers.
 */
export const orchestratorOf = (
  { registry, database, events, app, jobs, log }: FeatureContext,
  pick?: PickStep,
): SearchOrchestrator => {
  const existing = instances.get(registry);
  if (existing) return existing;
  const settings = () => readLanguageSettings(database);
  // Learned from the post-download check: stage 1's prior and the rule score's reputation part.
  const reputation = reputationOf(database);
  // The grab's VPN check. The language check runs it too, before the file list stage looks inside
  // a torrent, since that joins the swarm.
  let vpnPassedAt: number | undefined;
  const beforeGrab = async (options?: CallOptions): Promise<CheckResult> => {
    vpnPassedAt = undefined;
    const result = app.hasDecorator('downloadClientChecks')
      ? await app.downloadClientChecks.beforeGrab(options)
      : { ok: false, message: 'No download client is set up' };
    if (result.ok) vpnPassedAt = Date.now();
    return result;
  };
  const fileList = new TorrentFileListStage({
    // A second guard: no client unless the VPN check passed just now.
    client: () =>
      vpnPassedAt !== undefined && Date.now() - vpnPassedAt < vpnPassLastsMs
        ? registry.downloadClient
        : undefined,
    // Not behind the VPN guard: listing and removing torrents are calls to qBittorrent's Web API,
    // not to the swarm. Removing a leftover only takes it out of a swarm it may still be in, so
    // waiting for the VPN check would keep it there longer.
    sweepClient: () => registry.downloadClient,
    torrent: async (release, options) => {
      const url = database.releases.get(release.id)?.downloadUrl;
      const provider = registry.indexers.get(release.indexerId);
      return url && provider ? provider.fetchTorrent(url, options) : undefined;
    },
  });
  // Torrents with the stage's tag that it isn't holding: left by a crash, an abort or a failure.
  const sweep: Job['run'] = async ({ signal, log: jobLog }) => {
    const removed = await fileList.sweep({ signal });
    if (removed.length > 0) jobLog.info({ removed }, 'removed leftover file list torrents');
  };
  jobs.every(fileListSweepEveryMs, { name: fileListSweepJob, run: sweep });
  jobs.once({ name: `${fileListSweepJob}.startup`, run: sweep });
  const pipelines = languagePipelines({
    stages: [
      new ReleaseNameStage({ reputation }),
      new IndexerMetadataStage({ provider: (indexerId) => registry.indexers.get(indexerId) }),
      // Its cost tier keeps it for the grab, where it checks only an unsure pick.
      fileList,
      // Only asked when the cheaper stages are unsure or disagree. Its prompt holds no TMDB data.
      // With an AI set up but out of reach, the verdict waits on the judge and is asked again.
      new AiJudgeStage({ ai: currentAi(registry), configured: () => registry.ai !== undefined }),
    ],
    store: database.releases,
    threshold: () => settings().confidenceThreshold,
  });
  const orchestrator = new SearchOrchestrator({
    modules: registry.mediaTypes,
    indexers: registry.indexers,
    // Nyaa and nekoBT first for anime, and ahead in a tie.
    indexerOrder: (mediaType, indexers) =>
      mediaType === 'anime' ? preferAnimeIndexers(indexers) : undefined,
    // A game's search asks the categories the settings map to its platform, where they were changed.
    fanOut: (providers, query, options) =>
      searchAll(
        query.mediaType === 'game'
          ? providers.map((provider) =>
              withPlatformCategories(provider, (id) => database.gameCategories.get(id)),
            )
          : providers,
        query,
        options,
      ),
    // Games read with IGDB's names, as it caches them, for Needs attention.
    store: withGameDetailsIn(database, gameDetailsOf({ registry, database, log })),
    reputation: (release) => reputation.releaseFit(release),
    downloads: {
      client: () => registry.downloadClient,
      beforeGrab,
      category: (mediaType) =>
        database.downloadClient.get()?.categories[mediaType] ?? defaultCategories[mediaType],
      takeHeld: (releaseId) => fileList.take(releaseId),
      dropHeld: (releaseId) => fileList.drop(releaseId),
    },
    // The language gate wraps it, so the language policy applies to what the AI picks. With no AI
    // in reach, "Auto-pick closest match" grabs the top rule score.
    pick:
      pick ??
      new AiPick({
        ai: currentAi(registry),
        autoPickClosest: () => database.ai.get()?.autoPickClosest ?? true,
        taste: () => tasteFromStore(database),
        log: log.child({ part: 'pick' }),
      }),
    language: new LanguageGate({
      ...pipelines,
      settings,
      autoGrab: () => database.ai.get()?.autoGrab,
      held: fileList,
      checkVpn: beforeGrab,
    }),
    events,
    log: log.child({ part: 'search' }),
  });
  instances.set(registry, orchestrator);
  judges.set(registry, pipelines.grab);
  app.addHook('onClose', () => orchestrator.close());
  return orchestrator;
};

/**
 * The grab's language pipeline, which has every stage and shares its memory with the grabs: a
 * verdict waiting on the AI judge is asked again here with what the earlier stages found.
 */
export const grabJudgeOf = (context: FeatureContext): LanguagePipeline => {
  orchestratorOf(context);
  const judge = judges.get(context.registry);
  if (!judge) throw new Error('The language pipeline was not built');
  return judge;
};

/** Answers an orchestrator's refusal as a problem. */
export const answerRefusal = (error: unknown): never => {
  if (!(error instanceof OrchestratorError)) throw error;
  switch (error.kind) {
    case 'not_found':
      return fail(404, error.message);
    case 'unsupported':
      return fail(501, error.message);
    case 'conflict':
      return fail(409, error.message);
    case 'vpn':
      return fail(409, error.message, problemTypes.vpnCheckFailed);
    case 'unreachable':
      return fail(502, error.message);
  }
};

const noAi = { reachable: false, reason: 'No AI model is set up' } as const;

/** The AI client of the moment: settings changes replace `registry.ai`, so look it up per call. */
const currentAi = (registry: { ai: AiClient | undefined }): AiClient => ({
  complete: (request, options) => registry.ai?.complete(request, options) ?? Promise.resolve(noAi),
  getStatus: (options) => registry.ai?.getStatus(options) ?? Promise.resolve(noAi),
});
