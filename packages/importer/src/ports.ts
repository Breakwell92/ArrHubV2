// What the importer needs from the server. `Database` from `@arrhub/db` fits the store, and the
// registry fits the rest, so the server can pass its own objects as they are.
import type {
  BlocklistEntry,
  DownloadClient,
  DownloadItem,
  DownloadItemId,
  DownloadItemStatus,
  Episode,
  Grab,
  GrabId,
  GrabStatus,
  HistoryEvent,
  ImportResult,
  IsoDateTime,
  MediaFile,
  MediaFileId,
  MediaType,
  MediaTypeModule,
  Release,
  ReleaseId,
  ReleasePick,
  ReleasePickId,
  SearchTarget,
  ServerEvent,
  Title,
  TitleId,
} from '@arrhub/contracts';
import type { PostImportHook } from './hook.js';
import type { PathMapping } from './paths.js';
import type { FileSystem } from './transfer.js';

type NewDownloadItem = Omit<DownloadItem, 'id' | 'createdAt' | 'updatedAt'>;
type NewMediaFile = Omit<MediaFile, 'id' | 'addedAt'>;
/** Null clears an optional field. */
type Nullable<T> = { [K in keyof T]?: T[K] | null };

export type ImportRecord =
  | { downloadItemId: DownloadItemId; heldReason: string; updatedAt: IsoDateTime }
  | { downloadItemId: DownloadItemId; result: ImportResult; updatedAt: IsoDateTime };

export interface ImporterStore {
  titles: { get(id: TitleId): Title | undefined };
  episodes: { listByTitle(titleId: TitleId): Episode[] };
  releases: { get(id: ReleaseId): Release | undefined };
  grabs: {
    get(id: GrabId): Grab | undefined;
    list(filter?: { status?: GrabStatus }): Grab[];
    update(id: GrabId, patch: { status: GrabStatus; error?: string | null }): Grab | undefined;
  };
  downloads: {
    get(id: DownloadItemId): DownloadItem | undefined;
    list(filter?: { statuses?: readonly DownloadItemStatus[]; grabId?: GrabId }): DownloadItem[];
    create(input: NewDownloadItem): DownloadItem;
    update(id: DownloadItemId, patch: Nullable<NewDownloadItem>): DownloadItem | undefined;
    delete(id: DownloadItemId): boolean;
  };
  files: {
    listByTitle(titleId: TitleId): MediaFile[];
    findByPath(path: string): MediaFile | undefined;
    create(input: NewMediaFile): MediaFile;
    update(id: MediaFileId, patch: Nullable<NewMediaFile>): MediaFile | undefined;
    delete(id: MediaFileId): boolean;
  };
  history: { add(input: Omit<HistoryEvent, 'id' | 'createdAt'>): HistoryEvent };
  /** Who picked each grab's release and why, for the queue. */
  picks?: { get(id: ReleasePickId): ReleasePick | undefined };
  blocklist: { add(input: Omit<BlocklistEntry, 'id' | 'createdAt'>): BlocklistEntry };
  imports: {
    get(downloadItemId: DownloadItemId): ImportRecord | undefined;
    hold(downloadItemId: DownloadItemId, reason: string): void;
    finish(result: ImportResult): void;
  };
  /** Runs the calls as one transaction. */
  transaction<Result>(work: () => Result): Result;
}

export interface ImporterSettings {
  pathMappings: readonly PathMapping[];
  /** The only folders the importer writes in. */
  mediaRoots: readonly string[];
  /** The root folder for a title that has none of its own. */
  rootFolder(mediaType: MediaType): string | undefined;
}

export interface ImporterLog {
  warn(details: object, message: string): void;
  info(details: object, message: string): void;
}

export interface ImporterDeps {
  store: ImporterStore;
  /** The registry's media modules. */
  modules: { get(id: MediaType): MediaTypeModule | undefined };
  /** Undefined until a download client is set up. */
  client(): DownloadClient | undefined;
  settings(): ImporterSettings;
  events: { publish(event: ServerEvent): void };
  /** Starts an automatic search, for "search again". */
  searchAgain(target: SearchTarget): void;
  hook?: PostImportHook;
  fileSystem?: FileSystem;
  log?: ImporterLog;
  now?: () => Date;
}
