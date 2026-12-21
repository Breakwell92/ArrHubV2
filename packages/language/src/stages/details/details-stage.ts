import { LanguageSignalSchema, PluginError } from '@arrhub/contracts';
import type {
  CallOptions,
  IndexerId,
  IndexerProvider,
  LanguageFindings,
  LanguageSignal,
  LanguageStageContext,
  LanguageStagePlugin,
  LanguageStageRelease,
  LanguageStageResult,
  ReleaseId,
} from '@arrhub/contracts';
import { sameLanguages } from '../../verdict/languages.js';
import { KeyedLimiter } from './limiter.js';
import { attributeHint, categoryHint, trackHint, type Hint } from './metadata.js';
import { maxDescriptionLength, readDescription } from './page.js';
import { readTracks, type Tracks } from './tracks.js';

/** What the stage needs from an indexer. */
export type DetailsProvider = Pick<IndexerProvider, 'getCapabilities' | 'fetchDetails'>;

export interface IndexerMetadataStageOptions {
  /** The indexer's provider, or undefined when it has gone. */
  provider: (indexerId: IndexerId) => DetailsProvider | undefined;
  /** The least time between two details pages from one indexer. 2 seconds by default. */
  minIntervalMs?: number;
  /** How many releases' details pages to remember. 1000 by default. */
  cacheSize?: number;
  now?: () => Date;
}

interface Page {
  tracks: Tracks;
  description: string;
}

/** A lower-ranked source that names other audio cuts the confidence by this much. */
const disagreementFactor = 0.8;
const maxEvidenceLength = 500;

/**
 * Stage 2: what the tracker itself says. It reads the indexer's categories (Nyaa's "Raw" or
 * "English-translated") and Torznab `language` and `subs` attributes, then the details page's
 * audio and subtitle lists. The pipeline only runs it while stage 1 is unsure, and it fetches
 * nothing outside `evaluate`. Pages are fetched one at a time per indexer and cached per release.
 * It calls no model. The description it finds is indexer data, so the AI judge may read it.
 */
export class IndexerMetadataStage implements LanguageStagePlugin {
  readonly id = 'indexer_metadata' as const;
  readonly costTier = 1;
  readonly #provider: (indexerId: IndexerId) => DetailsProvider | undefined;
  readonly #limiter: KeyedLimiter;
  readonly #cacheSize: number;
  readonly #now: () => Date;
  readonly #pages = new Map<ReleaseId, Promise<Page | undefined>>();
  readonly #categoryNames = new Map<IndexerId, Promise<Map<number, string>>>();

  constructor(options: IndexerMetadataStageOptions) {
    this.#provider = options.provider;
    this.#limiter = new KeyedLimiter(options.minIntervalMs ?? 2000);
    this.#cacheSize = options.cacheSize ?? 1000;
    this.#now = options.now ?? (() => new Date());
  }

  async evaluate(
    release: LanguageStageRelease,
    context: LanguageStageContext,
    options?: CallOptions,
  ): Promise<LanguageStageResult | undefined> {
    const provider = this.#provider(release.indexerId);
    const categories = context.indexer?.categories ?? release.categories;
    const attributes = context.indexer?.attributes ?? release.attributes;

    const page = provider && (await this.#page(release, provider, options));
    const names = provider
      ? await this.#names(release.indexerId, provider, categories, options)
      : [];
    const hints = [
      page && trackHint(page.tracks),
      attributeHint(attributes),
      categoryHint(names),
    ].filter((hint): hint is Hint => hint !== undefined);

    const findings: LanguageFindings | undefined = page?.description
      ? { description: page.description }
      : undefined;
    const signal = this.#signal(hints, page?.tracks.evidence ?? []);
    if (!signal && !findings) return undefined;
    return { ...(signal && { signal }), ...(findings && { findings }) };
  }

  /** The details page's tracks, or undefined without a page. Failures other than a gone page throw. */
  #page(
    release: LanguageStageRelease,
    provider: DetailsProvider,
    options?: CallOptions,
  ): Promise<Page | undefined> | undefined {
    const url = release.detailsUrl;
    if (!url) return undefined;
    const cached = this.#pages.get(release.id);
    if (cached) return cached;
    const work = this.#fetch(release.indexerId, url, provider, options);
    this.#pages.set(release.id, work);
    work.catch(() => this.#pages.delete(release.id));
    if (this.#pages.size > this.#cacheSize) {
      const oldest = this.#pages.keys().next().value;
      if (oldest !== undefined) this.#pages.delete(oldest);
    }
    return work;
  }

  async #fetch(
    indexerId: IndexerId,
    url: string,
    provider: DetailsProvider,
    options?: CallOptions,
  ): Promise<Page | undefined> {
    await this.#limiter.wait(indexerId, options?.signal);
    let body: string;
    try {
      body = await provider.fetchDetails(url, options);
    } catch (error) {
      if (error instanceof PluginError && error.kind === 'not_found') return undefined;
      throw error;
    }
    const description = readDescription(body);
    return {
      tracks: readTracks(description),
      description: description.slice(0, maxDescriptionLength),
    };
  }

  /** The names of the release's categories. Empty when the indexer can't say. */
  async #names(
    indexerId: IndexerId,
    provider: DetailsProvider,
    categories: readonly number[],
    options?: CallOptions,
  ): Promise<string[]> {
    if (!categories.length) return [];
    let names = this.#categoryNames.get(indexerId);
    if (!names) {
      names = provider
        .getCapabilities(options)
        .then(({ categories: all }) => new Map(all.map(({ id, name }) => [id, name])));
      this.#categoryNames.set(indexerId, names);
    }
    try {
      const known = await names;
      return categories.flatMap((id) => known.get(id) ?? []);
    } catch {
      this.#categoryNames.delete(indexerId);
      return [];
    }
  }

  /** One signal from the hints, most trusted first. A disagreeing lesser hint lowers the confidence. */
  #signal(hints: readonly Hint[], evidence: readonly string[]): LanguageSignal | undefined {
    const audioHint = hints.find((hint) => hint.audio.length > 0);
    const subtitleHint = hints.find((hint) => hint.subtitles.length > 0);
    const lead = audioHint ?? subtitleHint;
    if (!lead) return undefined;

    let confidence = lead.confidence;
    const reasons = [lead.reason];
    for (const hint of hints) {
      if (hint === lead) continue;
      if (audioHint && hint.audio.length && !sameLanguages(hint.audio, audioHint.audio)) {
        confidence *= disagreementFactor;
        reasons.push(`${hint.reason}, which disagrees`);
      } else {
        reasons.push(hint.reason);
      }
    }
    return LanguageSignalSchema.parse({
      stage: this.id,
      audioLanguages: audioHint?.audio ?? [],
      subtitleLanguages: subtitleHint?.subtitles ?? [],
      confidence,
      reasons,
      ...(evidence.length > 0 && { evidence: evidence.join('\n').slice(0, maxEvidenceLength) }),
      checkedAt: this.#now().toISOString(),
    });
  }
}
