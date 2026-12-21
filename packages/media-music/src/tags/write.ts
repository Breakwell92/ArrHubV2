import { randomUUID } from 'node:crypto';
import { readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { tagFlac } from './flac.js';
import { tagMp3 } from './id3.js';
import type { TrackTags } from './tags.js';

const writers: Record<string, (file: Uint8Array, tags: TrackTags) => Uint8Array> = {
  flac: tagFlac,
  mp3: tagMp3,
};

/** Whether tags can be written to a file of this name: FLAC and MP3. */
export const canTag = (path: string): boolean =>
  Object.hasOwn(writers, /\.([^./\\]+)$/.exec(path)?.[1]?.toLowerCase() ?? '');

export type TagResult = { tagged: true; sizeBytes: number } | { tagged: false; reason: string };

/**
 * Writes the tags into the file. The tagged copy is written beside it and renamed over it, so a
 * hard link to the file, as the import makes to a download that is still seeding, keeps the
 * download's own bytes. A file of another format is left as it is.
 */
export async function writeTrackTags(path: string, tags: TrackTags): Promise<TagResult> {
  const extension = /\.([^./\\]+)$/.exec(path)?.[1]?.toLowerCase() ?? '';
  const writer = Object.hasOwn(writers, extension) ? writers[extension] : undefined;
  if (writer === undefined) return { tagged: false, reason: `no tag writer for .${extension}` };
  const tagged = writer(await readFile(path), tags);
  const { mode } = await stat(path);
  const temporary = `${path}.${randomUUID().slice(0, 8)}.tagging`;
  try {
    await writeFile(temporary, tagged, { mode });
    await rename(temporary, path);
  } catch (error) {
    await rm(temporary, { force: true });
    throw error;
  }
  return { tagged: true, sizeBytes: tagged.length };
}
