import { randomUUID } from 'node:crypto';
import { mkdir, readFile, readdir, rename, rm, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

/** The kinds of image the server keeps and serves. SVG is left out, because it can hold script. */
export const imageTypes = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
} as const;
export type ImageType = keyof typeof imageTypes;

const typeOfExtension = new Map<string, ImageType>(
  Object.entries(imageTypes).map(([type, ext]) => [ext, type as ImageType]),
);

export interface StoredImage {
  type: ImageType;
  bytes: Buffer;
}

interface Entry {
  file: string;
  type: ImageType;
  size: number;
  savedAt: number;
}

/**
 * Images on disk, one file each, named by image id. When there are more than `maxBytes`, the ones
 * used longest ago go. One older than `maxAgeMs` is fetched again.
 */
export class ImageStore {
  readonly #folder: string;
  readonly #maxBytes: number;
  readonly #maxAgeMs: number;
  // In order of use, the latest last.
  #entries: Promise<Map<string, Entry>> | undefined;
  #totalBytes = 0;

  constructor(folder: string, limits: { maxBytes: number; maxAgeMs: number }) {
    this.#folder = folder;
    this.#maxBytes = limits.maxBytes;
    this.#maxAgeMs = limits.maxAgeMs;
  }

  async read(id: string): Promise<StoredImage | undefined> {
    const entries = await this.#load();
    const entry = entries.get(id);
    if (!entry) return undefined;
    entries.delete(id);
    if (entry.savedAt < Date.now() - this.#maxAgeMs) {
      await this.#remove(entry);
      return undefined;
    }
    try {
      const bytes = await readFile(join(this.#folder, entry.file));
      entries.set(id, entry);
      return { type: entry.type, bytes };
    } catch {
      // Deleted behind our back. It is fetched again.
      this.#totalBytes -= entry.size;
      return undefined;
    }
  }

  async write(id: string, image: StoredImage): Promise<void> {
    const entries = await this.#load();
    const old = entries.get(id);
    if (old) {
      entries.delete(id);
      await this.#remove(old);
    }
    const file = `${id}.${imageTypes[image.type]}`;
    // Written whole, then renamed, so a crash never leaves half an image.
    const temporary = join(this.#folder, `${randomUUID()}.tmp`);
    try {
      await writeFile(temporary, image.bytes);
      await rename(temporary, join(this.#folder, file));
    } catch (error) {
      await rm(temporary, { force: true });
      throw error;
    }
    const entry = { file, type: image.type, size: image.bytes.length, savedAt: Date.now() };
    entries.set(id, entry);
    this.#totalBytes += entry.size;
    for (const [oldId, oldest] of entries) {
      if (this.#totalBytes <= this.#maxBytes) break;
      entries.delete(oldId);
      await this.#remove(oldest);
    }
  }

  /** Deletes every image older than `maxAgeMs`, and returns how many there were. */
  async prune(): Promise<number> {
    const entries = await this.#load();
    const before = Date.now() - this.#maxAgeMs;
    let removed = 0;
    for (const [id, entry] of [...entries]) {
      if (entry.savedAt >= before) continue;
      entries.delete(id);
      await this.#remove(entry);
      removed += 1;
    }
    return removed;
  }

  async #remove(entry: Entry): Promise<void> {
    this.#totalBytes -= entry.size;
    await rm(join(this.#folder, entry.file), { force: true });
  }

  #load(): Promise<Map<string, Entry>> {
    this.#entries ??= (async () => {
      await mkdir(this.#folder, { recursive: true });
      const found: (Entry & { id: string })[] = [];
      for (const file of await readdir(this.#folder)) {
        const match = /^([\w-]+)\.(\w+)$/.exec(file);
        const type = match?.[2] && typeOfExtension.get(match[2]);
        if (!match?.[1] || !type) {
          // Left by a write that was cut short.
          if (file.endsWith('.tmp')) await rm(join(this.#folder, file), { force: true });
          continue;
        }
        const { size, mtimeMs } = await stat(join(this.#folder, file));
        found.push({ id: match[1], file, type, size, savedAt: mtimeMs });
      }
      found.sort((left, right) => left.savedAt - right.savedAt);
      this.#totalBytes = found.reduce((total, { size }) => total + size, 0);
      return new Map(found.map(({ id, ...entry }) => [id, entry]));
    })().catch((error: unknown) => {
      // Tried again by the next request.
      this.#entries = undefined;
      throw error;
    });
    return this.#entries;
  }
}
