import {
  type AttentionEntry,
  AttentionEntrySchema,
  BlocklistEntrySchema,
  encodeEventId,
  encodeServerEvent,
  eventStreamHeartbeat,
  type GrabSummary,
  GrabSummarySchema,
  type HistoryEntry,
  HistoryEntrySchema,
  ImportResultSchema,
  type LibraryTitleDetail,
  type QueueItem,
  type ReleasePick,
  QueueItemSchema,
  type Search,
  type SearchRelease,
  SearchSchema,
  type ServerEvent,
} from '@arrhub/contracts';
import { id, type MockState } from './seed.js';

const keptEvents = 100;

/** Makes things happen: downloads progress, searches fill up, and finished files get checked. */
export const createSimulation = (state: MockState) => {
  const encoder = new TextEncoder();
  const streams = new Set<ReadableStreamDefaultController<Uint8Array>>();
  // The start time makes ids from before a reload unknown, as after a server restart.
  const run = Date.now().toString(36);
  const log: { number: number; event: ServerEvent }[] = [];
  let lastNumber = 0;
  let nextId = 1000;
  let ticks = 0;

  const eventId = (number: number) => `${run}-${String(number)}`;
  const now = () => new Date().toISOString();
  const newId = (kind: Parameters<typeof id>[0]) => id(kind, nextId++);

  const send = (text: string) => {
    for (const stream of streams) stream.enqueue(encoder.encode(text));
  };
  const emit = (event: ServerEvent) => {
    lastNumber += 1;
    // A copy, so a replay shows what was sent and not what it became.
    log.push({ number: lastNumber, event: structuredClone(event) });
    if (log.length > keptEvents) log.shift();
    send(encodeServerEvent(eventId(lastNumber), event));
  };
  const openCount = () => state.attention.filter((item) => !item.resolved).length;

  const addHistory = (
    type: HistoryEntry['type'],
    { titleId, titleName, releaseId }: QueueItem,
    message: string,
  ) => {
    const event = { type, titleId, titleName, releaseId, message };
    state.history.unshift(
      HistoryEntrySchema.parse({ id: newId('history'), ...event, createdAt: now() }),
    );
  };

  const grab = (
    title: LibraryTitleDetail,
    release: SearchRelease,
    pick: Pick<ReleasePick, 'pickedBy' | 'reason'> = {
      pickedBy: 'user',
      reason: 'You grabbed it yourself',
    },
  ): GrabSummary => {
    const shared = {
      titleId: title.id,
      releaseId: release.id,
      infoHash: release.infoHash,
      createdAt: now(),
      updatedAt: now(),
    };
    const summary = GrabSummarySchema.parse({ id: newId('grab'), ...shared, status: 'sent' });
    const item = QueueItemSchema.parse({
      ...shared,
      id: newId('download'),
      grabId: summary.id,
      titleName: title.title,
      torrentName: release.releaseName,
      sizeBytes: release.sizeBytes,
      downloadedBytes: 0,
      progress: 0,
      downloadBytesPerSecond: 0,
      status: 'downloading',
      pick: { pickedBy: pick.pickedBy, reason: pick.reason },
    });
    state.queue.unshift(item);
    addHistory('grabbed', item, release.releaseName);
    emit({ type: 'grab', grab: summary });
    emit({ type: 'queue_progress', items: [item], removed: [] });
    return summary;
  };

  /** The file a download turned out to hold is the one its shortlist verdict describes. */
  const finish = (item: QueueItem) => {
    const { titleId, titleName, releaseId } = item;
    const entry = state.shortlist.entries.find((candidate) => candidate.releaseId === releaseId);
    const passed = entry?.meetsRequirements !== false;
    // The check on the file itself decides, and is surer than anything before the download.
    const verdict = entry?.verdict && {
      ...entry.verdict,
      confidence: 0.99,
      decidingStage: 'downloaded_file_check' as const,
      reasons: ['Read the audio and subtitle tracks of the downloaded file'],
      signals: [
        ...entry.verdict.signals,
        {
          stage: 'downloaded_file_check' as const,
          audioLanguages: entry.verdict.audioLanguages,
          subtitleLanguages: entry.verdict.subtitleLanguages,
          confidence: 0.99,
          reasons: ['Read the audio and subtitle tracks of the downloaded file'],
          evidence: `${item.torrentName}.mkv`,
          checkedAt: now(),
        },
      ],
      checkedAt: now(),
    };
    const file = {
      sourcePath: `/downloads/${item.torrentName}.mkv`,
      destinationPath: `/media/${titleName}/${item.torrentName}.mkv`,
      sizeBytes: item.sizeBytes,
    };
    item.importResult = ImportResultSchema.parse({
      id: newId('import'),
      downloadItemId: item.id,
      grabId: item.grabId,
      titleId,
      status: passed ? 'imported' : 'rejected',
      files: passed ? [file] : [],
      verdict,
      createdAt: now(),
    });
    item.status = passed ? 'imported' : 'complete';
    item.downloadBytesPerSecond = 0;
    if (verdict) {
      emit({ type: 'language_check', titleId, releaseId, passed, verdict });
    }
    if (passed) addHistory('imported', item, item.torrentName);
    else {
      addHistory('language_check_failed', item, 'Only Japanese audio found');
      const attention = AttentionEntrySchema.parse({
        id: newId('attention'),
        titleId,
        titleName,
        kind: 'failed_check',
        releaseId,
        message: 'The file has only Japanese audio, but its name promised English.',
        verdict,
        offers: [],
        releases: state.releases.filter((release) => release.id === releaseId),
        resolved: false,
        createdAt: now(),
        updatedAt: now(),
      });
      state.attention.unshift(attention);
      emit({ type: 'attention_added', item: attention, openCount: openCount() });
    }
    emit({ type: 'import_done', result: item.importResult });
  };

  const moveQueue = () => {
    const items = state.queue.filter((item) => item.status === 'downloading');
    for (const item of items) {
      // Fast enough to watch one finish.
      const step = Math.ceil(item.sizeBytes / 40);
      item.downloadedBytes = Math.min(item.sizeBytes, item.downloadedBytes + step);
      item.progress = item.downloadedBytes / item.sizeBytes;
      item.downloadBytesPerSecond = step;
      item.etaSeconds = Math.ceil((item.sizeBytes - item.downloadedBytes) / step);
      item.updatedAt = now();
      if (item.progress === 1) finish(item);
    }
    if (items.length > 0) emit({ type: 'queue_progress', items, removed: [] });
  };

  /** One more indexer answers. */
  const moveSearch = (search: Search) => {
    const indexer = search.indexers.find(({ status }) => status === 'searching');
    if (!indexer) return;
    const { lastError } = state.indexers.find(({ id }) => id === indexer.indexerId)?.health ?? {};
    if (lastError === undefined) indexer.status = 'done';
    else Object.assign(indexer, { status: 'failed', error: lastError });

    const platform = state.searchPlatforms.get(search.id);
    const releases = state.releases.filter(
      (release) =>
        release.titleId === search.titleId &&
        (platform === undefined || release.parsed.platform === platform) &&
        search.indexers.some((one) => one.indexerId === release.indexerId && one.status === 'done'),
    );
    const found = new Set<string>(releases.map((release) => release.id));
    const rejected = state.shortlist.rejected.filter((entry) => found.has(entry.releaseId));
    const judged = [
      ...state.shortlist.entries,
      ...state.attention.filter((item) => !item.resolved).flatMap((item) => item.offers),
    ];
    const entries = releases
      .filter((release) => !rejected.some((entry) => entry.releaseId === release.id))
      .map(
        (release) =>
          judged.find((entry) => entry.releaseId === release.id) ?? {
            releaseId: release.id,
            score: 75,
            reasons: ['Good quality and plenty of seeders'],
            meetsRequirements: true,
            qualityName: release.parsed.quality,
            sizeBytes: release.sizeBytes,
            seeders: release.seeders,
          },
      )
      .sort((left, right) => right.score - left.score);
    const done = search.indexers.every(({ status }) => status !== 'searching');
    const best = entries.find((entry) => entry.meetsRequirements);
    const ai = best && state.aiPicks.find((one) => one.releaseId === best.releaseId);
    const pick = done &&
      best && {
        id: newId('pick'),
        titleId: search.titleId,
        releaseId: best.releaseId,
        shortlistId: search.id,
        reason: ai?.reason ?? best.reasons.join('. '),
        pickedBy: ai ? 'ai' : 'rules',
        ...(ai && { confidence: ai.confidence }),
        createdAt: now(),
      };
    const status = done ? 'done' : 'running';
    Object.assign(
      search,
      SearchSchema.parse({ ...search, status, entries, rejected, releases, ...(pick && { pick }) }),
    );
    emit({ type: 'search_progress', searchId: search.id });
  };

  /** One copy at a time, a tenth a tick, as the server converts one at a time. */
  const moveCopies = () => {
    const copy =
      state.copies.find(({ status }) => status === 'converting') ??
      state.copies.findLast(({ status }) => status === 'queued');
    if (!copy) return;
    copy.status = 'converting';
    copy.progress = Math.min(1, Math.round((copy.progress + 0.1) * 10) / 10);
    if (copy.progress === 1) {
      const keepMs = state.copySettings.keepDays * 86_400_000;
      Object.assign(copy, {
        status: 'ready',
        sizeBytes: copy.estimatedSizeBytes,
        expiresAt: new Date(Date.now() + keepMs).toISOString(),
      });
    }
    const { fileId, id: copyId, status, progress } = copy;
    emit({ type: 'copy_progress', fileId, copyId, status, progress });
  };

  /** A failed import tried again works: the path mapping it lacked is there now. */
  const importAgain = (item: QueueItem) => {
    const file = {
      sourcePath: `/downloads/${item.torrentName}.mkv`,
      destinationPath: `/media/${item.titleName}/${item.torrentName}.mkv`,
      sizeBytes: item.sizeBytes,
    };
    item.importResult = ImportResultSchema.parse({
      id: newId('import'),
      downloadItemId: item.id,
      grabId: item.grabId,
      titleId: item.titleId,
      status: 'imported',
      files: [file],
      createdAt: now(),
    });
    item.status = 'imported';
    delete item.error;
    item.updatedAt = now();
    addHistory('imported', item, item.torrentName);
    emit({ type: 'import_done', result: item.importResult });
    emit({ type: 'queue_progress', items: [item], removed: [] });
  };

  return {
    emit,
    newId,
    now,
    grab,
    importAgain,

    blocklist: (item: QueueItem) => {
      const { releaseId, titleId, infoHash, torrentName: releaseName } = item;
      state.blocklist.unshift(
        BlocklistEntrySchema.parse({
          id: newId('blocklist'),
          releaseId,
          releaseName,
          infoHash,
          titleId,
          reason: 'manual',
          createdAt: now(),
        }),
      );
      addHistory('blocklisted', item, releaseName);
    },

    resolveAttention: (item: AttentionEntry) => {
      Object.assign(item, { resolved: true, resolvedAt: now(), updatedAt: now() });
      emit({ type: 'attention_resolved', attentionItemId: item.id, openCount: openCount() });
    },

    /** Opens an event stream, first replaying what came after `lastEventId`. */
    connect: (lastEventId: string | null): ReadableStream<Uint8Array> => {
      let stream: ReadableStreamDefaultController<Uint8Array> | undefined;
      return new ReadableStream<Uint8Array>({
        start: (controller) => {
          stream = controller;
          streams.add(controller);
          const write = (text: string) => {
            controller.enqueue(encoder.encode(text));
          };
          if (lastEventId === null) {
            write(encodeEventId(eventId(lastNumber)));
            return;
          }
          const [lastRun, number] = lastEventId.split('-');
          const seen = Number(number);
          const oldest = log[0]?.number ?? lastNumber + 1;
          if (lastRun !== run || !(seen >= oldest - 1)) {
            write(encodeServerEvent(eventId(lastNumber), { type: 'resync' }));
            return;
          }
          write(encodeEventId(lastEventId));
          for (const entry of log) {
            if (entry.number > seen) write(encodeServerEvent(eventId(entry.number), entry.event));
          }
        },
        cancel: () => {
          if (stream) streams.delete(stream);
        },
      });
    },

    /** Moves everything on by one step. */
    tick: () => {
      ticks += 1;
      for (const search of state.searches) moveSearch(search);
      moveQueue();
      moveCopies();
      if (ticks % 15 === 0) {
        send(eventStreamHeartbeat);
        emit({ type: 'disk_space', disks: state.disks });
      }
      const indexer = state.indexers[(ticks / 20) % state.indexers.length];
      if (indexer) {
        emit({ type: 'indexer_health', health: { indexerId: indexer.id, ...indexer.health } });
      }
    },
  };
};
export type Simulation = ReturnType<typeof createSimulation>;
