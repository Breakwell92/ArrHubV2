import type { FileLinks, MediaFileId } from '@arrhub/contracts';
import { computed, onScopeDispose, shallowRef } from 'vue';
import { isExpired, saveFile } from './links';

export interface SeasonDownloadOptions {
  /** Asks the server for the season's links, in episode order. Called again when they run out. */
  load: () => Promise<FileLinks[]>;
  /** Where the files already handed over are remembered, so leaving and coming back carries on. */
  storageKey: string;
  save?: (links: FileLinks) => void;
  /** The pause between one file and the next, so the browser isn't handed a whole season at once. */
  gapMs?: number;
}

const readStarted = (key: string): MediaFileId[] => {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(key) ?? '[]');
    return Array.isArray(value)
      ? value.filter((id): id is MediaFileId => typeof id === 'string')
      : [];
  } catch {
    return [];
  }
};

const writeStarted = (key: string, ids: readonly MediaFileId[]) => {
  try {
    if (ids.length === 0) localStorage.removeItem(key);
    else localStorage.setItem(key, JSON.stringify(ids));
  } catch {
    // Private browsing can refuse storage. The page still works, it just forgets on leaving.
  }
};

const messageOf = (error: unknown) =>
  error instanceof Error ? error.message : 'The server could not be reached';

/**
 * Hands a season's files to the browser one after another. A browser page can't see a download's
 * progress, so this counts the files started; the browser's downloads list shows the rest.
 */
export const useSeasonDownload = ({
  load,
  storageKey,
  save = saveFile,
  gapMs = 3000,
}: SeasonDownloadOptions) => {
  const files = shallowRef<FileLinks[]>([]);
  const started = shallowRef<readonly MediaFileId[]>(readStarted(storageKey));
  const loading = shallowRef(false);
  const running = shallowRef(false);
  const error = shallowRef<string>();
  let stopWaiting: (() => void) | undefined;
  // Each start counts up, so a stopped run ends at its next step.
  let runs = 0;

  const total = computed(() => files.value.length);
  const totalBytes = computed(() => files.value.reduce((sum, file) => sum + file.sizeBytes, 0));
  const startedCount = computed(
    () => files.value.filter((file) => started.value.includes(file.id)).length,
  );
  const remaining = computed(() => files.value.filter((file) => !started.value.includes(file.id)));
  const done = computed(() => total.value > 0 && remaining.value.length === 0);

  const refresh = async () => {
    loading.value = true;
    try {
      files.value = await load();
      error.value = undefined;
    } catch (reason) {
      error.value = messageOf(reason);
    } finally {
      loading.value = false;
    }
  };

  const markStarted = (id: MediaFileId) => {
    if (started.value.includes(id)) return;
    started.value = [...started.value, id];
    writeStarted(storageKey, started.value);
  };

  /** The file's links, asked for again if they have run out. */
  const freshLinks = async (id: MediaFileId): Promise<FileLinks | undefined> => {
    const current = files.value.find((file) => file.id === id);
    if (current && !isExpired(current)) return current;
    files.value = await load();
    return files.value.find((file) => file.id === id);
  };

  const wait = (ms: number) =>
    new Promise<void>((resolve) => {
      const timer = setTimeout(finish, ms);
      function finish() {
        clearTimeout(timer);
        stopWaiting = undefined;
        resolve();
      }
      stopWaiting = finish;
    });

  /** Saves one file now, such as one that failed or that someone wants first. */
  const saveOne = async (id: MediaFileId) => {
    try {
      const links = await freshLinks(id);
      if (!links) return;
      save(links);
      markStarted(id);
      error.value = undefined;
    } catch (reason) {
      error.value = messageOf(reason);
    }
  };

  /** Starts every file not yet handed over, in episode order, with a pause between them. */
  const start = async () => {
    if (running.value) return;
    running.value = true;
    error.value = undefined;
    const run = (runs += 1);
    const current = () => run === runs;
    try {
      for (let next = remaining.value[0]; next && current(); next = remaining.value[0]) {
        const links = await freshLinks(next.id);
        if (!current()) break;
        if (!links) {
          // Gone from the season since the list loaded, such as replaced by a better copy.
          error.value = `${next.fileName} is no longer in the library`;
          break;
        }
        save(links);
        markStarted(links.id);
        if (remaining.value.length > 0) await wait(gapMs);
      }
    } catch (reason) {
      // Such as a dropped connection while asking for new links. "Carry on" starts from here.
      error.value = messageOf(reason);
    } finally {
      if (current()) running.value = false;
    }
  };

  const stop = () => {
    runs += 1;
    running.value = false;
    stopWaiting?.();
  };

  /** Forgets what was started, to download the whole season again. */
  const reset = () => {
    stop();
    started.value = [];
    writeStarted(storageKey, []);
  };

  onScopeDispose(stop);

  return {
    files,
    started,
    loading,
    running,
    error,
    total,
    totalBytes,
    startedCount,
    remaining,
    done,
    refresh,
    start,
    stop,
    reset,
    saveOne,
  };
};
