import { open, realpath } from 'node:fs/promises';
import type { FileHandle } from 'node:fs/promises';
import { extname, isAbsolute, relative, sep } from 'node:path';
import type { Readable } from 'node:stream';
import { parseRange } from './range.js';

/** The file can't be served. The message is safe to show, and never holds the path. */
export class NotServableError extends Error {
  override readonly name = 'NotServableError';
}

/** A library file, open for reading. Close it unless its stream is read, which closes it. */
export interface LibraryFile {
  /** With symlinks resolved. */
  path: string;
  size: number;
  modified: Date;
  handle: FileHandle;
}

const isInside = (root: string, path: string): boolean => {
  const between = relative(root, path);
  return (
    between === '' || (between !== '..' && !between.startsWith(`..${sep}`) && !isAbsolute(between))
  );
};

const real = (path: string) => realpath(path).catch(() => undefined);

/**
 * Opens a file only when it is inside one of the roots once symlinks are resolved, so a link in
 * the library can't lead out of it. With no roots, nothing can be opened.
 */
export const openLibraryFile = async (
  path: string,
  roots: readonly string[],
): Promise<LibraryFile> => {
  const file = await real(path);
  if (file === undefined) throw new NotServableError('The file is missing from the disk');
  const realRoots = await Promise.all(roots.map(real));
  if (!realRoots.some((root) => root !== undefined && isInside(root, file))) {
    throw new NotServableError('The file is not inside a media folder');
  }
  const handle = await open(file, 'r');
  const stats = await handle.stat();
  if (!stats.isFile()) {
    await handle.close();
    throw new NotServableError('The path is not a file');
  }
  return { path: file, size: stats.size, modified: stats.mtime, handle };
};

const mediaTypes: Record<string, string> = {
  '.mp4': 'video/mp4',
  '.m4v': 'video/mp4',
  '.mov': 'video/quicktime',
  '.webm': 'video/webm',
  '.mkv': 'video/x-matroska',
  '.avi': 'video/x-msvideo',
  '.ts': 'video/mp2t',
  '.aac': 'audio/aac',
  '.aif': 'audio/aiff',
  '.aiff': 'audio/aiff',
  '.flac': 'audio/flac',
  '.m4a': 'audio/mp4',
  '.mp3': 'audio/mpeg',
  '.oga': 'audio/ogg',
  '.ogg': 'audio/ogg',
  '.opus': 'audio/ogg',
  '.wav': 'audio/wav',
};

/** What a player needs to see in Content-Type. */
export const mediaType = (path: string): string =>
  mediaTypes[extname(path).toLowerCase()] ?? 'application/octet-stream';

export interface FileRequest {
  range?: string | undefined;
  ifRange?: string | undefined;
  /** For HEAD: the headers, and nothing to read. */
  headOnly?: boolean;
}

export interface FileResponse {
  status: 200 | 206 | 416;
  headers: Record<string, string>;
  /** Undefined for a 416 or HEAD, and the file is closed then. */
  body: Readable | undefined;
}

const etagOf = (file: LibraryFile) =>
  `"${file.size.toString(16)}-${Math.floor(file.modified.getTime()).toString(16)}"`;

/** If-Range holds an ETag or a date. A range of a file that has changed since is no use. */
const unchanged = (ifRange: string, etag: string, modified: Date) =>
  ifRange.startsWith('"') || ifRange.startsWith('W/')
    ? ifRange === etag
    : Date.parse(ifRange) === Math.floor(modified.getTime() / 1000) * 1000;

/** Answers a request for a file, or the part of it a Range header asks for. */
export const respondWithFile = async (
  file: LibraryFile,
  request: FileRequest,
  contentType: string,
): Promise<FileResponse> => {
  const etag = etagOf(file);
  const headers: Record<string, string> = {
    'accept-ranges': 'bytes',
    'content-type': contentType,
    etag,
    'last-modified': file.modified.toUTCString(),
    'x-content-type-options': 'nosniff',
  };
  const useRange = request.ifRange === undefined || unchanged(request.ifRange, etag, file.modified);
  const range = useRange ? parseRange(request.range, file.size) : undefined;
  if (range === 'unsatisfiable' || request.headOnly === true || file.size === 0) {
    await file.handle.close();
  }
  if (range === 'unsatisfiable') {
    return {
      status: 416,
      headers: { ...headers, 'content-range': `bytes */${String(file.size)}` },
      body: undefined,
    };
  }
  const { start, end } = range ?? { start: 0, end: file.size - 1 };
  const length = end - start + 1;
  if (range)
    headers['content-range'] = `bytes ${String(start)}-${String(end)}/${String(file.size)}`;
  headers['content-length'] = String(length);
  const body =
    request.headOnly === true || length === 0
      ? undefined
      : file.handle.createReadStream({ start, end, autoClose: true });
  return { status: range ? 206 : 200, headers, body };
};
