import { Readable } from 'node:stream';
import { ZipFile } from 'yazl';
import { cleanFileName } from './name.js';

/** One file to put in a ZIP. */
export interface ArchiveEntry {
  /** Its place in the ZIP, with `/` between folders. */
  name: string;
  size: number;
  modified: Date;
  /** Called when the ZIP reaches the file, so only one is open at a time. */
  open: () => Promise<Readable>;
}

export interface Archive {
  /** Exact, so a browser can show how far a download has got. */
  size: number;
  body: Readable;
}

/**
 * Each path's place in a ZIP: under `root`, with the folders below the one that holds them all, so
 * an album's disc folders stay. Two names that come out the same are told apart by a number.
 */
export const archiveNames = (root: string, paths: readonly string[]): string[] => {
  // Stored paths may come from Windows or Linux.
  const parts = paths.map((path) => path.split(/[\\/]/));
  const shortest = Math.min(...parts.map(({ length }) => length - 1));
  let shared = 0;
  while (shared < shortest && parts.every((part) => part[shared] === parts[0]?.[shared])) {
    shared += 1;
  }
  const used = new Set<string>();
  return parts.map((part) => {
    const name = [root, ...part.slice(shared)].map(cleanFileName).join('/');
    const [, stem = name, extension = ''] = /^(.*?)(\.[^./]+)?$/.exec(name) ?? [];
    let unique = name;
    for (let count = 2; used.has(unique.toLowerCase()); count += 1) {
      unique = `${stem} (${String(count)})${extension}`;
    }
    used.add(unique.toLowerCase());
    return unique;
  });
};

/**
 * A ZIP of the files, made as it is read and never written to disk. The files are stored as they
 * are: music doesn't get smaller, and it lets the size be known from the start. A file that can't be
 * read, or whose size changed, ends the stream with an error, so a broken ZIP never looks whole.
 */
export const createArchive = (entries: readonly ArchiveEntry[]): Archive => {
  const zip = new ZipFile();
  const body: unknown = zip.outputStream;
  // It is a PassThrough, though its types say less.
  if (!(body instanceof Readable)) throw new Error('The ZIP is not a stream');
  let reading: Readable | undefined;
  zip.on('error', (error: Error) => body.destroy(error));
  // Such as when the download is cancelled.
  body.on('close', () => reading?.destroy());

  for (const { name, size, modified, open } of entries) {
    zip.addReadStreamLazy(name, { size, mtime: modified, compress: false }, (give) => {
      const start = async () => {
        const stream = await open();
        if (body.destroyed) {
          stream.destroy();
          return;
        }
        reading = stream;
        stream.on('error', (error) => body.destroy(error));
        give(undefined, stream);
      };
      start().catch((error: unknown) =>
        body.destroy(error instanceof Error ? error : new Error(String(error))),
      );
    });
  }

  let total = -1;
  const setTotal = (size: number) => {
    total = size;
  };
  // Called at once when every size is known. Its types leave the size out.
  zip.end({ forceZip64Format: false, comment: '' }, setTotal as () => void);
  if (total < 0) throw new Error('The size of the ZIP is not known');
  return { size: total, body };
};
