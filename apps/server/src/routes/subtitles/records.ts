import { SubtitleSearchSchema } from '@arrhub/contracts';
import type { MediaFileId, SubtitleSearch } from '@arrhub/contracts';
import type { Database } from '@arrhub/db';
import { z } from 'zod';

/** Where the last search of each file is kept, with when to search again. */
export const recordsKey = 'subtitles.searches';

const RecordsSchema = z.record(z.string(), SubtitleSearchSchema);

/** The last subtitle search of each file, in the settings store. */
export class SearchRecords {
  readonly #settings: Database['settings'];

  constructor(settings: Database['settings']) {
    this.#settings = settings;
  }

  all(): Record<string, SubtitleSearch> {
    return this.#settings.get(recordsKey, RecordsSchema) ?? {};
  }

  get(fileId: MediaFileId): SubtitleSearch | undefined {
    return this.all()[fileId];
  }

  set(fileId: MediaFileId, search: SubtitleSearch): void {
    this.#settings.set(recordsKey, { ...this.all(), [fileId]: SubtitleSearchSchema.parse(search) });
  }

  delete(fileIds: readonly string[]): void {
    if (fileIds.length === 0) return;
    const gone = new Set(fileIds);
    const kept = Object.entries(this.all()).filter(([id]) => !gone.has(id));
    this.#settings.set(recordsKey, Object.fromEntries(kept));
  }

  /** The files whose next search is due. */
  due(now: Date): MediaFileId[] {
    return Object.entries(this.all())
      .filter(
        ([, { nextAttemptAt }]) =>
          nextAttemptAt !== undefined && Date.parse(nextAttemptAt) <= now.getTime(),
      )
      .map(([id]) => id as MediaFileId);
  }
}
