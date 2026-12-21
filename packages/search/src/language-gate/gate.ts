// The language gate: judges each release's language with the language engine, refuses a wrong one,
// ranks a fallback below full matches, and holds an unsure pick for Needs attention.
import type {
  AiSettings,
  CallOptions,
  CheckResult,
  LanguageCode,
  LanguagePreference,
  LanguageSettings,
  LanguageStageRelease,
  LanguageVerdict,
  LibraryItem,
  Release,
  ReleaseId,
  SearchScope,
} from '@arrhub/contracts';
import { decide, defaultLanguageSettings, effectivePreference } from '@arrhub/language';
import type { JudgeContext, LanguageDecision } from '@arrhub/language';
import type { LanguageHook, LanguageResult } from '../filters/filters.js';
import { evaluate, scopeEpisodes } from '../orchestrator/evaluate.js';
import type { EvaluateContext, Evaluation, Found } from '../orchestrator/evaluate.js';
import type { PickDecision, PickStep } from '../orchestrator/pick.js';
import type { LanguageCheck, LanguagePort } from '../orchestrator/ports.js';

/** Judges one release. `LanguagePipeline` from `@arrhub/language` fits. */
export interface LanguageJudge {
  judge(
    release: LanguageStageRelease,
    context: JudgeContext,
    options?: CallOptions,
  ): Promise<LanguageVerdict | undefined>;
}

export type AutoGrab = AiSettings['autoGrab'];

export interface LanguageGateOptions {
  /** Judges while searching, with the stages that read what is at hand: the name and the indexer. */
  search: LanguageJudge;
  /**
   * Judges an unsure pick before it is grabbed, with the stages that wait on a torrent too, so
   * nothing large downloads before the check. Defaults to `search`.
   */
  grab?: LanguageJudge;
  /** Read at each search. The defaults until they are saved. */
  settings?: () => LanguageSettings | undefined;
  /** "Grab when confident", the default, or "Always ask". Read at each pick. */
  autoGrab?: () => AutoGrab | undefined;
  /**
   * Keeps the torrent the file list stage adds for an unsure pick, so the grab can start it.
   * `TorrentFileListStage` from `@arrhub/language` fits. The grab takes it through `DownloadPort`.
   */
  held?: HeldTorrents;
  /**
   * The VPN check the grab runs, `DownloadPort.beforeGrab`. The grab stages run only once it
   * passes, since looking inside a torrent joins its swarm.
   */
  checkVpn: (options?: CallOptions) => Promise<CheckResult>;
}

export interface HeldTorrents {
  hold(releaseId: ReleaseId): void;
  drop(releaseId: ReleaseId): Promise<void>;
}

const names = new Intl.DisplayNames(['en'], { type: 'language' });

const nameOf = (code: string): string => {
  try {
    return names.of(code) ?? code;
  } catch {
    return code;
  }
};

const listOf = (codes: readonly string[]) => codes.map(nameOf).join(' and ');

const preferenceNames: Record<LanguagePreference, string> = {
  english_required: 'English required',
  english_preferred: 'English preferred',
  original_preferred: 'original language preferred',
  any: 'any language',
};

/** A verdict in words, such as "Japanese audio and no subtitles known (80% sure)". */
export const describeVerdict = (verdict: LanguageVerdict | undefined): string => {
  if (!verdict) return 'Nothing says what language it is in';
  const audio = verdict.audioLanguages.length > 0 ? listOf(verdict.audioLanguages) : 'unknown';
  const subtitles =
    verdict.subtitleLanguages.length > 0
      ? `${listOf(verdict.subtitleLanguages)} subtitles`
      : 'no subtitles known';
  const sure = Math.round(verdict.confidence * 100);
  return `${audio} audio and ${subtitles} (${String(sure)}% sure)`;
};

// A full match ranks first, then a fallback, then a release whose language is unsure.
const fallbackRank = 1;
const unsureRank = 2;

export class LanguageGate implements LanguagePort {
  readonly #options: LanguageGateOptions;

  constructor(options: LanguageGateOptions) {
    this.#options = options;
  }

  forSearch(item: LibraryItem, scope: SearchScope): LanguageSearch {
    return new LanguageSearch(this.#options, item, scope);
  }
}

/** The language check of one search: what it judged, and the policy on its pick. */
export class LanguageSearch implements LanguageCheck {
  /** The title's own preference, else its type's default. */
  readonly preference: LanguagePreference;
  readonly threshold: number;
  readonly #options: LanguageGateOptions;
  readonly #context: JudgeContext;
  readonly #originalLanguage: LanguageCode | undefined;
  /** Undefined for a release no stage could say anything about. */
  readonly #verdicts = new Map<ReleaseId, LanguageVerdict | undefined>();
  readonly #releases = new Map<ReleaseId, Release>();

  constructor(options: LanguageGateOptions, item: LibraryItem, scope: SearchScope) {
    const settings = options.settings?.() ?? defaultLanguageSettings;
    const { title } = item;
    this.#options = options;
    this.preference = effectivePreference(title, settings);
    this.threshold = settings.confidenceThreshold;
    this.#originalLanguage = title.originalLanguage;
    const episodes = scopeEpisodes(item, scope).length;
    this.#context = {
      // Stages must keep this from any model, as it can come from TMDB.
      title: {
        mediaType: title.mediaType,
        title: title.title,
        ...(title.originalTitle !== undefined && { originalTitle: title.originalTitle }),
        ...(title.year !== undefined && { year: title.year }),
        ...(title.originalLanguage !== undefined && { originalLanguage: title.originalLanguage }),
      },
      preference: this.preference,
      ...(episodes > 0 && { expectedEpisodes: episodes }),
    };
  }

  /** What is known of a release's language: its verdict, if judged, and the decision on it. */
  decision(releaseId: ReleaseId): LanguageDecision & { verdict?: LanguageVerdict } {
    const verdict = this.#verdicts.get(releaseId);
    if (!verdict) return { action: this.preference === 'any' ? 'grab' : 'hold', match: 'no_match' };
    const options = { threshold: this.threshold, originalLanguage: this.#originalLanguage };
    return { ...decide(verdict, this.preference, options), verdict };
  }

  /**
   * The language filter. It judges by the title's effective preference, not the one it is given.
   * A release not judged yet passes for now.
   */
  readonly hook: LanguageHook = (release): LanguageResult => {
    if (this.preference === 'any' || !this.#verdicts.has(release.id)) return { ok: true };
    const { action, match, verdict } = this.decision(release.id);
    const said = describeVerdict(verdict);
    const wanted = preferenceNames[this.preference];
    const known = verdict ? { verdict } : {};
    if (action === 'skip') return { ok: false, reason: `${said}: not ${wanted}`, ...known };
    if (action === 'hold') {
      return { ok: true, ...known, rank: unsureRank, note: `Language unsure: ${said}` };
    }
    if (match === 'fallback') {
      return {
        ok: true,
        ...known,
        rank: fallbackRank,
        note: `Only a fallback for ${wanted}: ${said}`,
      };
    }
    return { ok: true, ...known };
  };

  /**
   * Evaluates with the language filter. Only releases that pass every other filter and make the
   * shortlist or the offers are judged, so it evaluates again until each of those is judged.
   * Under "any language" nothing is judged.
   */
  async evaluate(
    found: readonly Found[],
    context: EvaluateContext,
    options: CallOptions = {},
  ): Promise<Evaluation> {
    for (const { release } of found) this.#releases.set(release.id, release);
    const withHook = { ...context, language: this.hook };
    for (;;) {
      const evaluation = evaluate(found, withHook);
      if (this.preference === 'any') return evaluation;
      const shown = [...evaluation.entries, ...evaluation.offers.map(({ entry }) => entry)];
      const next = shown.filter(({ releaseId }) => !this.#verdicts.has(releaseId));
      if (next.length === 0) return this.#withVerdicts(evaluation);
      await Promise.all(
        next.map(async ({ releaseId }) => {
          const release = this.#releases.get(releaseId);
          const verdict = release && (await this.#judge(this.#options.search, release, options));
          this.#verdicts.set(releaseId, verdict);
        }),
      );
    }
  }

  /**
   * The pick step with the confidence policy. "Always ask" sends every pick to Needs attention.
   * Otherwise an unsure pick is judged again with the grab stages: grabbed if that makes it sure,
   * held for Needs attention if not, and passed over for the next pick if it is the wrong language.
   */
  guard(pick: PickStep): PickStep {
    return {
      pick: async (input, options = {}) => {
        let { candidates } = input;
        while (candidates.length > 0) {
          const decision = await pick.pick({ ...input, candidates }, options);
          if (decision.action === 'ask') return decision;
          const outcome = await this.#check(decision, options);
          if (outcome !== 'wrong_language') return outcome;
          candidates = candidates.filter(({ release }) => release.id !== decision.releaseId);
        }
        return {
          action: 'ask',
          kind: 'approval_required',
          reason: `Each pick turned out not to be ${preferenceNames[this.preference]}`,
        };
      },
    };
  }

  async #check(
    decision: Extract<PickDecision, { action: 'grab' }>,
    options: CallOptions,
  ): Promise<PickDecision | 'wrong_language'> {
    const { releaseId } = decision;
    const release = this.#releases.get(releaseId);
    const name = release?.releaseName ?? 'the pick';
    if (this.#options.autoGrab?.() === 'always_ask') {
      const { verdict } = this.decision(releaseId);
      return {
        action: 'ask',
        kind: 'approval_required',
        reason: `"Always ask" is on. V2 would grab ${name}: ${decision.reason}`,
        releaseId,
        ...(verdict && { verdict }),
      };
    }
    if (this.preference === 'any') return decision;
    let known = this.decision(releaseId);
    let unchecked = '';
    if (known.action === 'hold' && release) {
      const vpn = await this.#checkVpn(options);
      if (vpn.ok) {
        const grab = this.#options.grab ?? this.#options.search;
        const { held } = this.#options;
        held?.hold(releaseId);
        try {
          this.#verdicts.set(releaseId, await this.#judge(grab, release, options));
          known = this.decision(releaseId);
        } finally {
          // Kept only for a grab, which takes it.
          if (known.action !== 'grab') await held?.drop(releaseId);
        }
      } else {
        unchecked = `. The torrent was not checked, as the VPN check failed: ${vpn.message}`;
      }
    }
    const { action, verdict } = known;
    if (action === 'skip') return 'wrong_language';
    if (action === 'hold') {
      const said = describeVerdict(verdict);
      return {
        action: 'ask',
        kind: 'low_confidence',
        reason: `Not sure enough of the language of ${name} to grab it: ${said}${unchecked}`,
        confidence: verdict?.confidence ?? 0,
        releaseId,
        ...(verdict && { verdict }),
      };
    }
    return {
      ...decision,
      reason: `${decision.reason}. Language: ${describeVerdict(verdict)}`,
      ...(verdict && { verdict }),
    };
  }

  /** The VPN check, as failed when it can't run. */
  async #checkVpn(options: CallOptions): Promise<{ ok: true } | { ok: false; message: string }> {
    try {
      const result = await this.#options.checkVpn(options);
      return result.ok ? { ok: true } : { ok: false, message: result.message ?? 'no reason given' };
    } catch (error) {
      options.signal?.throwIfAborted();
      const reason = error instanceof Error ? error.message : 'unknown error';
      return { ok: false, message: `it could not run (${reason})` };
    }
  }

  /** A judgement that fails says nothing, so the release counts as unsure. */
  async #judge(
    judge: LanguageJudge,
    release: Release,
    options: CallOptions,
  ): Promise<LanguageVerdict | undefined> {
    const shown: Partial<Release> = { ...release };
    delete shown.downloadUrl;
    const context: JudgeContext = {
      ...this.#context,
      indexer: { categories: release.categories, attributes: release.attributes },
    };
    try {
      return await judge.judge(shown as LanguageStageRelease, context, options);
    } catch (error) {
      options.signal?.throwIfAborted();
      if (error instanceof Error && error.name === 'AbortError') throw error;
      return undefined;
    }
  }

  /** Each judged release with its verdict and how it meets the preference. */
  #withVerdicts(evaluation: Evaluation): Evaluation {
    const releases = evaluation.releases.map((release) => {
      const { verdict, match } = this.decision(release.id);
      return verdict ? { ...release, verdict, languageMatch: match } : release;
    });
    return { ...evaluation, releases };
  }
}
