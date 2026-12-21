// What the orchestrator needs from the server. Each is a part of the database, the registry or the
// download client checks, so the server can pass its own objects as they are.
import type {
  AttentionItem,
  AttentionItemId,
  BlocklistEntry,
  CallOptions,
  CheckResult,
  DownloadClient,
  DownloadItem,
  Episode,
  Grab,
  GrabId,
  GrabStatus,
  Indexer,
  IndexerId,
  IndexerProvider,
  IndexerQuery,
  IndexerResult,
  InfoHash,
  LibraryItem,
  MediaFile,
  MediaType,
  MediaTypeModule,
  QualityProfile,
  QualityProfileId,
  Release,
  ReleaseId,
  ReleasePick,
  Season,
  SeasonId,
  SearchScope,
  ServerEvent,
  Shortlist,
  ShortlistEntry,
  ShortlistId,
  Title,
  TitleId,
} from '@arrhub/contracts';
import type { ShortlistRelease } from '../filters/filters.js';
import type { EvaluateContext, Evaluation, Found } from './evaluate.js';
import type { PickStep } from './pick.js';

export type NewAttention = Omit<
  AttentionItem,
  'id' | 'resolved' | 'resolvedAt' | 'createdAt' | 'updatedAt'
>;

/** The repositories it uses. `Database` from `@arrhub/db` fits. */
export interface OrchestratorStore {
  titles: {
    get(id: TitleId): Title | undefined;
    list(filter?: { mediaType?: MediaType; monitored?: boolean }): Title[];
  };
  seasons: { get(id: SeasonId): Season | undefined };
  episodes: { listByTitle(titleId: TitleId): Episode[] };
  files: { listByTitle(titleId: TitleId): MediaFile[] };
  qualityProfiles: {
    get(id: QualityProfileId): QualityProfile | undefined;
    list(): QualityProfile[];
  };
  indexers: { get(id: IndexerId): Indexer | undefined };
  blocklist: { list(): BlocklistEntry[] };
  releases: { record(seen: Omit<Release, 'id' | 'createdAt'>): Release };
  shortlists: { create(input: Omit<Shortlist, 'id' | 'createdAt'>): Shortlist };
  picks: { create(input: Omit<ReleasePick, 'id' | 'createdAt'>): ReleasePick };
  grabs: {
    create(input: Omit<Grab, 'id' | 'createdAt' | 'updatedAt'>): Grab;
    update(
      id: GrabId,
      patch: { status: GrabStatus; infoHash?: InfoHash; error?: string },
    ): Grab | undefined;
    list(filter?: { titleId?: TitleId }): Grab[];
  };
  downloads: { list(filter?: { grabId?: GrabId }): DownloadItem[] };
  attention: {
    create(input: NewAttention): AttentionItem;
    update(
      id: AttentionItemId,
      patch: { message: string; offers: ShortlistEntry[]; shortlistId: ShortlistId },
    ): AttentionItem | undefined;
    listOpen(titleId?: TitleId): AttentionItem[];
    countOpen(): number;
  };
}

/** How one indexer's part of a search ended, as `searchAll` in `@arrhub/indexers` reports it. */
export interface FanOutOutcome {
  indexerId: IndexerId;
  status: 'done' | 'skipped' | 'failed';
  error?: Error;
}

/** Searches every indexer at once. `searchAll` from `@arrhub/indexers` fits. */
export type FanOut = (
  providers: readonly IndexerProvider[],
  query: IndexerQuery,
  options: CallOptions & { onOutcome?: (outcome: FanOutOutcome) => void },
) => Promise<{ results: IndexerResult[] }>;

export interface DownloadPort {
  /** Undefined until a download client is set up. */
  client(): DownloadClient | undefined;
  /** The VPN check. Nothing is sent unless it is ok. */
  beforeGrab(options?: CallOptions): Promise<CheckResult>;
  /** The client's category for a media type. */
  category(mediaType: MediaType): string | undefined;
  /**
   * The torrent the language check left stopped in the client for this release, now the grab's.
   * `TorrentFileListStage.take` fits.
   */
  takeHeld?(releaseId: ReleaseId): { infoHash: InfoHash } | undefined;
}

/** The language check of one search. */
export interface LanguageCheck {
  /** Judges what it needs to, then evaluates with the language filter. */
  evaluate(
    found: readonly Found[],
    context: EvaluateContext,
    options?: CallOptions,
  ): Promise<Evaluation>;
  /** The pick step, with the confidence policy on what it picks. */
  guard(pick: PickStep): PickStep;
}

/** The language engine. `LanguageGate` from this package fits. */
export interface LanguagePort {
  forSearch(item: LibraryItem, scope: SearchScope): LanguageCheck;
}

export interface OrchestratorLog {
  warn(details: object, message: string): void;
  info(details: object, message: string): void;
}

export interface OrchestratorDeps {
  /** The registry's media modules. */
  modules: { get(id: MediaType): MediaTypeModule | undefined; list(): MediaTypeModule[] };
  /** The registry's indexer providers. */
  indexers: { list(): IndexerProvider[] };
  /**
   * A media type's indexers in the order to search them, best first. A release from an earlier
   * one wins a tie in score. Undefined, or not given, keeps the registry's order and no tie-break.
   */
  indexerOrder?: (
    mediaType: MediaType,
    indexers: readonly Indexer[],
  ) => readonly Indexer[] | undefined;
  fanOut: FanOut;
  store: OrchestratorStore;
  downloads: DownloadPort;
  pick: PickStep;
  /** Without it, every language passes and every pick is grabbed. */
  language?: LanguagePort;
  /**
   * How far a release's group labels languages correctly, 0 to 1, from the language engine's
   * reputation. The rule score gives it at most its reputation weight. Without it, neutral.
   */
  reputation?: (release: ShortlistRelease) => number;
  events: { publish(event: ServerEvent): void };
  log?: OrchestratorLog;
  now?: () => Date;
}

/** A search or grab that can't go ahead, with a message to show. */
export class OrchestratorError extends Error {
  override readonly name = 'OrchestratorError';

  constructor(
    readonly kind: 'not_found' | 'unsupported' | 'conflict' | 'vpn' | 'unreachable',
    message: string,
  ) {
    super(message);
  }
}
