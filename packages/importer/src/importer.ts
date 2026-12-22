// Watches ArrHub's torrents, and imports each one that finishes. Nothing here knows one media type
// from another: the media module chooses and names the files.
import { randomUUID } from 'node:crypto';
import { rm, stat } from 'node:fs/promises';
import { dirname, isAbsolute, join } from 'node:path';
import { ImportResultIdSchema, keepsTitleFolder, PluginError } from '@arrhub/contracts';
import type {
  CallOptions,
  DownloadClient,
  DownloadItem,
  DownloadItemId,
  Grab,
  ImportResult,
  ImportStatus,
  LanguageStageRelease,
  LanguageVerdict,
  LibraryItem,
  MediaTypeModule,
  QueueItem,
  Release,
  SearchTarget,
  Title,
  TorrentStatus,
} from '@arrhub/contracts';
import { grabTag } from '@arrhub/search';
import { targetOf } from './failures/failures.js';
import { isOurs } from './failures/ports.js';
import { continueImport } from './hook.js';
import type {
  ImportCandidate,
  PostImportDecision,
  PostImportHook,
  PostImportInput,
} from './hook.js';
import { inside, mapPath, strictlyInside } from './paths.js';
import type { ImporterDeps, ImporterSettings } from './ports.js';
import { queuePick } from './queue-pick.js';
import { placeFile } from './transfer.js';

/** A failed import is tried again after this long, in case the cause has gone. */
export const retryFailedMs = 60 * 60_000;

/** An import that can't go ahead, with a message to show. */
class ImportProblem extends Error {
  constructor(
    message: string,
    readonly status: Extract<ImportStatus, 'failed' | 'skipped'> = 'failed',
  ) {
    super(message);
  }
}

const problem = (message: string, status?: 'failed' | 'skipped'): never => {
  throw new ImportProblem(message, status);
};

/**
 * A queue action that can't go ahead: `not_found` when the download or its torrent is gone,
 * `conflict` when the download is not in a state that allows it, `unreachable` when qBittorrent
 * didn't answer.
 */
export class QueueError extends Error {
  override readonly name = 'QueueError';

  constructor(
    readonly kind: 'not_found' | 'conflict' | 'unreachable',
    message: string,
  ) {
    super(message);
  }
}

/** A file system error from Node, which names the path it was about. */
type FsError = Error & { code?: unknown; syscall?: unknown; path?: unknown; dest?: unknown };

/** Permission denied, as "ArrHub can't write to <folder>", rather than Node's own words. */
const deniedMessage = (error: FsError): string | undefined => {
  if (error.code !== 'EACCES' && error.code !== 'EPERM') return undefined;
  const path = typeof error.dest === 'string' ? error.dest : error.path;
  if (typeof path !== 'string') return undefined;
  // A folder it couldn't make is named itself; a file, by the folder it goes in.
  const folder = error.syscall === 'mkdir' ? path : dirname(path);
  return `ArrHub can't write to ${folder}. Give the user ArrHub runs as write access to the media folder.`;
};

const messageOf = (error: unknown): string =>
  error instanceof Error && error.message
    ? (deniedMessage(error) ?? error.message)
    : 'Something went wrong';

// qBittorrent reports both as finished: `complete` has also stopped seeding.
const isFinished = ({ status }: TorrentStatus) => status === 'seeding' || status === 'complete';

/**
 * What goes in the title's own folder: the named path less the folder the naming format chose for
 * the title. Undefined when the path doesn't start with that folder.
 */
const inTitleFolder = (named: string, folder: string | undefined): string | undefined => {
  if (folder === undefined || folder === '') return undefined;
  const prefix = `${folder}/`;
  return named.startsWith(prefix) && named.length > prefix.length
    ? named.slice(prefix.length)
    : undefined;
};

const sameHash = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

interface Live {
  downloadBytesPerSecond: number;
  etaSeconds?: number;
}

interface Plan {
  input: PostImportInput;
  root: string;
}

export class Importer {
  readonly #deps: ImporterDeps;
  readonly #live = new Map<DownloadItemId, Live>();
  /** Imports under way, so the poll, a retry and a resume never import one download twice. */
  readonly #running = new Map<DownloadItemId, Promise<ImportResult | undefined>>();
  #clientFailing = false;
  #hook: PostImportHook;

  constructor(deps: ImporterDeps) {
    this.#deps = deps;
    this.#hook = deps.hook ?? continueImport;
  }

  /** Replaces the post-import hook. The language engine's stage 5 calls this in phase 2. */
  useHook(hook: PostImportHook): void {
    this.#hook = hook;
  }

  get #now(): Date {
    return this.#deps.now?.() ?? new Date();
  }

  /**
   * Reads every torrent of a grab still downloading, updates its download items, imports those
   * that have finished, and sends what changed on the events stream.
   */
  async poll(options: CallOptions = {}): Promise<void> {
    const client = this.#deps.client();
    if (!client) return;
    for (const grab of this.#deps.store.grabs.list({ status: 'sent' })) {
      options.signal?.throwIfAborted();
      let torrents: TorrentStatus[];
      try {
        torrents = await client.listByTag(grabTag(grab.id), options);
      } catch (error) {
        if (!(error instanceof PluginError)) throw error;
        // Once, not every few seconds while it is down.
        if (!this.#clientFailing)
          this.#deps.log?.warn({ err: error }, 'qBittorrent did not answer');
        this.#clientFailing = true;
        return;
      }
      this.#clientFailing = false;
      await this.#pollGrab(grab, torrents, client, options);
    }
  }

  /** Imports a held download, without asking the post-import hook again. */
  async resume(
    downloadItemId: DownloadItemId,
    options: CallOptions & { verdict?: LanguageVerdict } = {},
  ): Promise<ImportResult | undefined> {
    const { store } = this.#deps;
    const item =
      store.downloads.get(downloadItemId) ?? fail('not_found', 'No such download in the queue');
    const client = this.#deps.client() ?? fail('unreachable', 'No download client is set up');
    const torrent = (await client.listByTag(grabTag(item.grabId), options)).find((t) =>
      sameHash(t.infoHash, item.infoHash),
    );
    if (!torrent) return fail('not_found', 'The torrent is no longer in qBittorrent');
    if (this.#running.has(item.id)) fail('conflict', 'This download is already being imported');
    return this.#once(item.id, () =>
      this.#import(item, torrent, client, options, { resume: true, verdict: options.verdict }),
    );
  }

  /**
   * Tries a failed import again now, the way the hourly retry does, post-import hook included. A
   * retry while the download is already being imported waits for that import and answers with its
   * result. Undefined when the hook paused the import.
   */
  async retry(
    downloadItemId: DownloadItemId,
    options: CallOptions = {},
  ): Promise<ImportResult | undefined> {
    const { store } = this.#deps;
    const running = this.#running.get(downloadItemId);
    if (running) return running;
    const found =
      store.downloads.get(downloadItemId) ?? fail('not_found', 'No such download in the queue');
    const client = this.#deps.client() ?? fail('unreachable', 'No download client is set up');
    let torrents: TorrentStatus[];
    try {
      torrents = await client.listByTag(grabTag(found.grabId), options);
    } catch (error) {
      if (error instanceof PluginError) fail('unreachable', error.message);
      throw error;
    }
    // The poll may have started or finished this import while qBittorrent answered.
    const started = this.#running.get(downloadItemId);
    if (started) return started;
    const item =
      store.downloads.get(downloadItemId) ?? fail('not_found', 'No such download in the queue');
    const record = store.imports.get(item.id);
    if (!record || !('result' in record) || record.result.status !== 'failed') {
      fail('conflict', 'Only a failed import can be tried again');
    }
    const torrent =
      torrents.find((t) => sameHash(t.infoHash, item.infoHash)) ??
      fail('not_found', 'The torrent is no longer in qBittorrent');
    if (!isFinished(torrent)) fail('conflict', 'qBittorrent has not finished this download');
    const result = await this.#once(item.id, () => this.#import(item, torrent, client, options));
    const now = store.downloads.get(item.id);
    if (now) {
      this.#deps.events.publish({
        type: 'queue_progress',
        items: [this.queueItem(now)],
        removed: [],
      });
    }
    return result;
  }

  /** A download as the queue shows it. */
  queueItem(item: DownloadItem): QueueItem {
    const { store } = this.#deps;
    const live = this.#live.get(item.id);
    const record = store.imports.get(item.id);
    return {
      ...item,
      titleName: store.titles.get(item.titleId)?.title ?? item.torrentName,
      downloadBytesPerSecond: live?.downloadBytesPerSecond ?? 0,
      ...(live?.etaSeconds !== undefined && { etaSeconds: live.etaSeconds }),
      ...(record && 'result' in record && { importResult: record.result }),
      ...queuePick(store, item),
    };
  }

  /**
   * Removes a download from qBittorrent with its data, and from the queue. The library keeps
   * what was imported: those files are links or copies. Only a torrent in an `arrhub-` category
   * that carries the grab's tag is touched, so one that Radarr or Sonarr added never is.
   */
  async remove(
    downloadItemId: DownloadItemId,
    choices: { blocklist?: boolean; searchAgain?: boolean },
    options: CallOptions = {},
  ): Promise<void> {
    const { store, events } = this.#deps;
    const item =
      store.downloads.get(downloadItemId) ?? fail('not_found', 'No such download in the queue');
    const client = this.#deps.client();
    if (client) {
      try {
        const tagged = await client.listByTag(grabTag(item.grabId), options);
        const ours = tagged.filter((torrent) => isOurs(torrent, item.grabId));
        if (ours.some((torrent) => sameHash(torrent.infoHash, item.infoHash))) {
          await client.remove(item.infoHash, { ...options, deleteData: true });
        }
      } catch (error) {
        if (error instanceof PluginError) fail('unreachable', error.message);
        throw error;
      }
    }
    const release = store.releases.get(item.releaseId);
    store.transaction(() => {
      if (choices.blocklist && release) {
        store.blocklist.add({
          releaseId: release.id,
          releaseName: release.releaseName,
          titleId: item.titleId,
          reason: 'manual',
        });
        store.history.add({
          type: 'blocklisted',
          titleId: item.titleId,
          releaseId: release.id,
          grabId: item.grabId,
          message: `Blocklisted ${release.releaseName}`,
        });
      }
      const grab = store.grabs.get(item.grabId);
      if (grab?.status === 'sent') {
        store.grabs.update(grab.id, { status: 'failed', error: 'Removed from the queue' });
      }
      store.downloads.delete(item.id);
    });
    this.#live.delete(item.id);
    events.publish({ type: 'queue_progress', items: [], removed: [item.id] });
    if (choices.searchAgain) this.#deps.searchAgain(this.#targetOf(item, release));
  }

  async #pollGrab(
    grab: Grab,
    torrents: readonly TorrentStatus[],
    client: DownloadClient,
    options: CallOptions,
  ): Promise<void> {
    const { store } = this.#deps;
    const { pathMappings } = this.#deps.settings();
    const changed = new Map<DownloadItemId, DownloadItem>();
    const items = store.downloads.list({ grabId: grab.id });

    for (const torrent of torrents) {
      const existing = items.find((item) => sameHash(item.infoHash, torrent.infoHash));
      if (existing?.status === 'imported') continue;
      const before = existing && JSON.stringify(this.queueItem(existing));
      const fields = {
        torrentName: torrent.torrentName,
        sizeBytes: torrent.sizeBytes,
        downloadedBytes: torrent.downloadedBytes,
        progress: torrent.progress,
        seeders: torrent.seeders,
        leechers: torrent.leechers,
        status: torrent.status,
        downloadPath: mapPath(torrent.contentPath ?? torrent.savePath, pathMappings),
        error: torrent.error ?? this.#importMessage(existing),
      };
      let item: DownloadItem;
      if (existing) {
        const same = Object.entries(fields).every(
          ([key, value]) => existing[key as keyof DownloadItem] === value,
        );
        item = same
          ? existing
          : (store.downloads.update(existing.id, nullsFor(fields)) ?? existing);
      } else {
        item = store.downloads.create({
          ...withoutUndefined(fields),
          grabId: grab.id,
          titleId: grab.titleId,
          releaseId: grab.releaseId,
          infoHash: torrent.infoHash,
        });
      }
      this.#live.set(item.id, {
        downloadBytesPerSecond: torrent.downloadBytesPerSecond,
        ...(torrent.etaSeconds !== undefined && { etaSeconds: torrent.etaSeconds }),
      });
      if (torrent.status === 'error' && existing?.status !== 'error') {
        store.history.add({
          type: 'download_failed',
          titleId: item.titleId,
          releaseId: item.releaseId,
          grabId: grab.id,
          message: `${item.torrentName}: ${torrent.error ?? 'qBittorrent reported an error'}`,
        });
      }
      if (isFinished(torrent) && !this.#running.has(item.id) && this.#shouldImport(item)) {
        await this.#once(item.id, () => this.#import(item, torrent, client, options));
        item = store.downloads.get(item.id) ?? item;
      }
      if (before !== JSON.stringify(this.queueItem(item))) changed.set(item.id, item);
    }

    // Removed in qBittorrent before it was imported.
    for (const item of items) {
      if (item.status === 'imported' || item.status === 'error') continue;
      if (torrents.some((torrent) => sameHash(torrent.infoHash, item.infoHash))) continue;
      const message = 'The torrent is no longer in qBittorrent';
      const gone = store.downloads.update(item.id, { status: 'error', error: message }) ?? item;
      store.history.add({
        type: 'download_failed',
        titleId: item.titleId,
        releaseId: item.releaseId,
        grabId: grab.id,
        message: `${item.torrentName}: ${message}`,
      });
      changed.set(item.id, gone);
    }

    const now = store.downloads.list({ grabId: grab.id });
    if (now.length > 0 && now.every(({ status }) => status === 'imported')) {
      store.grabs.update(grab.id, { status: 'grabbed' });
    } else if (torrents.length === 0 && now.length > 0) {
      // A torrent in qBittorrent may recover from an error, but one that is gone won't.
      store.grabs.update(grab.id, {
        status: 'failed',
        error: 'The torrent is no longer in qBittorrent',
      });
    }
    if (changed.size > 0) {
      this.#deps.events.publish({
        type: 'queue_progress',
        items: [...changed.values()].map((item) => this.queueItem(item)),
        removed: [],
      });
    }
  }

  /** Not while held, nor once it has ended, except a failure that is old enough to try again. */
  #shouldImport(item: DownloadItem): boolean {
    const record = this.#deps.store.imports.get(item.id);
    if (!record) return true;
    if (!('result' in record) || record.result.status !== 'failed') return false;
    return this.#now.getTime() - Date.parse(record.updatedAt) >= retryFailedMs;
  }

  /** Runs one import of a download, and keeps it in `#running` until it ends. */
  #once(
    downloadItemId: DownloadItemId,
    work: () => Promise<ImportResult | undefined>,
  ): Promise<ImportResult | undefined> {
    // Registered before the work starts, as the work runs from the next microtask.
    const run = Promise.resolve()
      .then(work)
      .finally(() => this.#running.delete(downloadItemId));
    this.#running.set(downloadItemId, run);
    return run;
  }

  #importMessage(item: DownloadItem | undefined): string | undefined {
    const record = item && this.#deps.store.imports.get(item.id);
    if (!record) return undefined;
    if (!('result' in record)) return `Import paused: ${record.heldReason}`;
    return record.result.error && `Import failed: ${record.result.error}`;
  }

  async #import(
    item: DownloadItem,
    torrent: TorrentStatus,
    client: DownloadClient,
    options: CallOptions,
    resumed?: { resume: true; verdict: LanguageVerdict | undefined },
  ): Promise<ImportResult | undefined> {
    const { store, log } = this.#deps;
    const settings = this.#deps.settings();
    let plan: Plan;
    try {
      plan = await this.#plan(item, torrent, client, settings, options);
    } catch (error) {
      return this.#end(item, error);
    }
    let verdict = resumed?.verdict;
    if (!resumed) {
      let decision: PostImportDecision;
      try {
        decision = await this.#hook(plan.input, options);
      } catch (error) {
        return this.#end(item, error);
      }
      if (decision.action === 'pause') {
        store.transaction(() => {
          store.imports.hold(item.id, decision.reason);
          store.downloads.update(item.id, { error: `Import paused: ${decision.reason}` });
        });
        log?.info({ downloadItemId: item.id, reason: decision.reason }, 'import paused');
        return undefined;
      }
      verdict = decision.verdict;
    }

    const { files } = plan.input;
    try {
      for (const file of files) {
        await placeFile(file.sourcePath, file.destinationPath, this.#deps.fileSystem);
      }
    } catch (error) {
      return this.#end(item, error);
    }
    const superseded = this.#record(plan, verdict);
    await this.#deleteSuperseded(superseded, files, settings);
    return this.#end(item, undefined, { files, verdict });
  }

  /** Chooses and names the files, and checks each source is there. */
  async #plan(
    item: DownloadItem,
    torrent: TorrentStatus,
    client: DownloadClient,
    settings: ImporterSettings,
    options: CallOptions,
  ): Promise<Plan> {
    const { store, modules } = this.#deps;
    const title =
      store.titles.get(item.titleId) ?? problem('The title is no longer in the library');
    const module =
      modules.get(title.mediaType) ?? problem(`Importing ${title.mediaType} is not built yet`);
    const release = store.releases.get(item.releaseId) ?? problem('The release is not known');
    const files =
      (await client.getFiles(item.infoHash, options)) ??
      problem('qBittorrent has no file list for this torrent');
    const stored = { title, episodes: store.episodes.listByTitle(title.id) };
    // Filled in by the module where the library doesn't keep it, such as a game's name. Only for
    // choosing and naming the files: what is recorded stays the stored title.
    let libraryItem: LibraryItem = stored;
    if (module.prepare) {
      try {
        libraryItem = await module.prepare(stored, 'import', options);
      } catch (error) {
        options.signal?.throwIfAborted();
        if (!(error instanceof PluginError)) throw error;
        problem(`The files can't be named yet: ${error.message}`);
      }
    }
    const chosen = module.selectFiles(
      files.filter(({ wanted }) => wanted),
      libraryItem,
    );
    if (chosen.length === 0) problem('The download has no files worth importing', 'skipped');

    const ownFolder = this.#ownFolder(title, module, settings);
    let root: string | undefined;
    // Only needed for a file that goes where the naming format puts it.
    const rootFolder = (): string => {
      if (root !== undefined) return root;
      const folder =
        title.rootFolder ??
        settings.rootFolder(title.mediaType) ??
        problem(`There is no root folder for this title, nor a ${title.mediaType} media folder`);
      if (!settings.mediaRoots.some((mediaRoot) => inside(mediaRoot, folder))) {
        problem(
          `The root folder ${folder} is not inside a media root, so nothing is written there`,
        );
      }
      root = folder;
      return folder;
    };
    if (ownFolder === undefined) rootFolder();
    const savePath = mapPath(torrent.savePath, settings.pathMappings);
    const candidates: ImportCandidate[] = [];
    for (const { file, episodes } of chosen) {
      const sourcePath = join(savePath, ...file.path.split('/'));
      if (!strictlyInside(savePath, sourcePath)) problem(`${file.path} is outside the download`);
      const request = { file, episodes, item: libraryItem, release: release.parsed };
      const named = module.buildPath(request);
      const rest =
        ownFolder === undefined ? undefined : inTitleFolder(named, module.buildFolder?.(request));
      let destinationPath: string;
      if (ownFolder !== undefined && rest !== undefined) {
        destinationPath = join(ownFolder, ...rest.split('/'));
        if (!strictlyInside(ownFolder, destinationPath)) {
          problem(`${rest} is outside the title's folder`);
        }
      } else {
        if (ownFolder !== undefined) {
          this.#deps.log?.warn(
            { titleId: title.id, folder: ownFolder, named },
            "The file's name doesn't start with the title's folder, so it goes where the naming format puts it",
          );
        }
        const folder = rootFolder();
        destinationPath = join(folder, ...named.split('/'));
        if (!strictlyInside(folder, destinationPath))
          problem(`${named} is outside the root folder`);
      }
      if (candidates.some((other) => other.destinationPath === destinationPath)) {
        problem(`Two files would both be named ${named}`);
      }
      const found = await stat(sourcePath).catch(() =>
        problem(
          `${sourcePath} is not there. If qBittorrent sees its files under another path, add a path mapping`,
        ),
      );
      candidates.push({ sourcePath, destinationPath, sizeBytes: found.size, episodes });
    }
    // Without its link, which can hold an indexer key.
    const safeRelease: Partial<Release> = { ...release };
    delete safeRelease.downloadUrl;
    return {
      input: {
        title,
        release: safeRelease as LanguageStageRelease,
        download: item,
        files: candidates,
      },
      root: ownFolder ?? rootFolder(),
    };
  }

  /**
   * The title's own folder, when it has one that can be written in: a whole path inside a media
   * root, for a media type with one folder per title. Otherwise undefined, and said in the log, so
   * the files go where the naming format puts them.
   */
  #ownFolder(
    title: Title,
    module: MediaTypeModule,
    { mediaRoots }: ImporterSettings,
  ): string | undefined {
    const { folder } = title;
    if (folder === undefined) return undefined;
    const why = !keepsTitleFolder(title.mediaType)
      ? `${title.mediaType} has no folder per title`
      : module.buildFolder === undefined
        ? `the ${title.mediaType} module can't name a title's folder`
        : !isAbsolute(folder) || !mediaRoots.some((mediaRoot) => strictlyInside(mediaRoot, folder))
          ? 'it is not inside a media root'
          : undefined;
    if (why === undefined) return folder;
    this.#deps.log?.warn(
      { titleId: title.id, folder },
      `The title's own folder is not used, as ${why}, so files go where the naming format puts them`,
    );
    return undefined;
  }

  /** Records the files in the library, and returns the paths of the files they replace. */
  #record({ input }: Plan, verdict: LanguageVerdict | undefined): string[] {
    const { store } = this.#deps;
    const { title, release, files } = input;
    const destinations = new Set(files.map(({ destinationPath }) => destinationPath));
    return store.transaction(() => {
      const superseded: string[] = [];
      // A game's files replace only those for the same platform, so each platform keeps its own.
      const samePlatform = (old: { releaseId?: Release['id'] | undefined }) =>
        title.mediaType !== 'game' ||
        (old.releaseId !== undefined &&
          store.releases.get(old.releaseId)?.parsed.platform === release.parsed.platform);
      for (const old of store.files.listByTitle(title.id)) {
        if (destinations.has(old.path)) continue;
        const overlaps = files.some(({ episodes }) =>
          episodes.length === 0
            ? old.episodeIds.length === 0 && samePlatform(old)
            : episodes.some(({ id }) => old.episodeIds.includes(id)),
        );
        if (!overlaps) continue;
        store.files.delete(old.id);
        superseded.push(old.path);
      }
      for (const file of files) {
        const record = {
          titleId: title.id,
          episodeIds: file.episodes.map(({ id }) => id),
          path: file.destinationPath,
          sizeBytes: file.sizeBytes,
          quality: release.parsed.quality ?? null,
          releaseGroup: release.parsed.releaseGroup ?? null,
          releaseId: release.id,
          verdict: verdict ?? null,
        };
        const existing = store.files.findByPath(file.destinationPath);
        if (existing) store.files.update(existing.id, record);
        else store.files.create(withoutUndefined(nullsToUndefined(record)));
      }
      return superseded;
    });
  }

  /** Only inside a media root, and never a file just imported from. */
  async #deleteSuperseded(
    paths: readonly string[],
    files: readonly ImportCandidate[],
    { mediaRoots }: ImporterSettings,
  ): Promise<void> {
    for (const path of paths) {
      if (!mediaRoots.some((root) => strictlyInside(root, path))) continue;
      if (files.some(({ sourcePath }) => sourcePath === path)) continue;
      await rm(path, { force: true }).catch((error: unknown) => {
        this.#deps.log?.warn({ err: error, path }, 'a replaced library file was not deleted');
      });
    }
  }

  /** Stores how the import ended, writes its history, and announces it. */
  #end(
    item: DownloadItem,
    error: unknown,
    done?: { files: readonly ImportCandidate[]; verdict: LanguageVerdict | undefined },
  ): ImportResult {
    const { store, events } = this.#deps;
    const status: ImportStatus = done
      ? 'imported'
      : error instanceof ImportProblem
        ? error.status
        : 'failed';
    const message = done ? undefined : messageOf(error);
    const result: ImportResult = {
      id: ImportResultIdSchema.parse(randomUUID()),
      downloadItemId: item.id,
      grabId: item.grabId,
      titleId: item.titleId,
      status,
      files: (done?.files ?? []).map(({ sourcePath, destinationPath, sizeBytes }) => ({
        sourcePath,
        destinationPath,
        sizeBytes,
      })),
      ...(done?.verdict && { verdict: done.verdict }),
      ...(message !== undefined && { error: message }),
      createdAt: this.#now.toISOString(),
    };
    const count = result.files.length;
    store.transaction(() => {
      store.imports.finish(result);
      store.downloads.update(
        item.id,
        done ? { status: 'imported', error: null } : { error: `Import failed: ${message ?? ''}` },
      );
      store.history.add({
        type: done ? 'imported' : 'import_failed',
        titleId: item.titleId,
        releaseId: item.releaseId,
        grabId: item.grabId,
        message: done
          ? `Imported ${String(count)} ${count === 1 ? 'file' : 'files'} from ${item.torrentName}`
          : `${item.torrentName}: ${message ?? 'the import failed'}`,
      });
    });
    events.publish({ type: 'import_done', result });
    return result;
  }

  /** The narrowest search that covers the release: its episode, its season, or the title. */
  #targetOf(item: DownloadItem, release: Release | undefined): SearchTarget {
    return targetOf(this.#deps.store, item, release);
  }
}

function fail(kind: QueueError['kind'], message: string): never {
  throw new QueueError(kind, message);
}

/** For a patch, where null clears a field and undefined keeps it. */
function nullsFor<T extends object>(fields: T): { [K in keyof T]: T[K] | null } {
  return Object.fromEntries(Object.entries(fields).map(([key, value]) => [key, value ?? null])) as {
    [K in keyof T]: T[K] | null;
  };
}

function nullsToUndefined<T extends object>(fields: T): { [K in keyof T]: Exclude<T[K], null> } {
  return Object.fromEntries(
    Object.entries(fields).map(([key, value]) => [key, value ?? undefined]),
  ) as { [K in keyof T]: Exclude<T[K], null> };
}

function withoutUndefined<T extends object>(fields: T): T {
  return Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== undefined)) as T;
}
