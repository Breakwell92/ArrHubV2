import { join } from 'node:path';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { pino, stdSerializers } from 'pino';
import type { DestinationStream, Logger } from 'pino';
import roll from 'pino-roll';

const hidden = '[redacted]';

/**
 * Takes secrets out of a finished log line. It works on the text rather than on named fields, so it
 * also covers error messages, stack traces and whatever a feature logs.
 */
export const createScrubber = (secrets: readonly string[]): ((line: string) => string) => {
  const known = new Set(
    secrets.flatMap((secret) => [JSON.stringify(secret).slice(1, -1), encodeURIComponent(secret)]),
  );
  return (line) => {
    let result = line;
    for (const secret of known) result = result.replaceAll(secret, hidden);
    return (
      result
        // An indexer can put its key anywhere in a URL, so only the host is safe to keep.
        .replace(
          /\b(?!file:)([a-z][\w+.-]*:\/\/)(?:[^\s"\\/@]*@)?([^\s"\\/?#]*)([^\s"\\]*)/gi,
          (_, scheme: string, host: string, rest: string) =>
            `${scheme}${host}${rest.length > 1 ? `/${hidden}` : rest}`,
        )
        .replace(/\bmagnet:\?[^\s"\\]*/gi, `magnet:${hidden}`)
        .replace(
          /([?&](?:signature|[\w-]*token|[\w-]*key|password|secret)=)[^&#\s"\\]*/gi,
          `$1${hidden}`,
        )
        .replace(/\b(Bearer|Basic) +[\w.~+/=-]{8,}/gi, `$1 ${hidden}`)
        .replace(
          /"([\w-]*(?:authorization|cookie|password|token|secret|signature|api[-_]?key|passkey))":"(?:[^"\\]|\\.)*"/gi,
          `"$1":"${hidden}"`,
        )
    );
  };
};

/** Only these fields, because libraries attach requests, with their headers, to their errors. */
const serializeError = (error: unknown) => {
  if (!(error instanceof Error)) return { message: String(error) };
  const { type, message, stack } = stdSerializers.err(error);
  return { type, message, stack, ...('code' in error && { code: error.code }) };
};

export const createLogger = (
  stream: DestinationStream,
  level: string,
  secrets: readonly string[],
): Logger =>
  pino(
    {
      level,
      serializers: {
        err: serializeError,
        // Without the query, which can hold a signature.
        req: ({ method, url }: FastifyRequest) => ({ method, path: url.split('?', 1)[0] }),
        res: ({ statusCode }: FastifyReply) => ({ statusCode }),
      },
      hooks: { streamWrite: createScrubber(secrets) },
    },
    stream,
  );

export interface ServerLog {
  log: Logger;
  /** Writes what is still in memory, for when the process is about to die. */
  flush: () => void;
  close: () => Promise<void>;
}

/** Logs to standard output, and to files in `folder` that roll over and stay under 70 MB in all. */
export const openLog = async (
  folder: string,
  level: string,
  secrets: readonly string[],
): Promise<ServerLog> => {
  const file = await roll({
    file: join(folder, 'arrhub'),
    extension: '.log',
    size: '10m',
    // Besides the one in use.
    limit: { count: 5, removeOtherLogFiles: true },
    mkdir: true,
  });
  // A full disk must not stop the server. Standard output still works.
  file.on('error', (error: Error) => {
    process.stderr.write(`The log file can't be written: ${error.message}\n`);
  });
  return {
    log: createLogger(pino.multistream([process.stdout, file]), level, secrets),
    flush: () => {
      try {
        file.flushSync();
      } catch {
        // The file isn't open yet. Standard output has it all.
      }
    },
    close: () =>
      new Promise((resolve) => {
        file.once('close', resolve);
        file.end();
      }),
  };
};
