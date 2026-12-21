import { spawn } from 'node:child_process';

export interface FfmpegRun {
  /** What ffmpeg prints on stdout, as it comes. With `-progress pipe:1`, its progress. */
  onOutput: (text: string) => void;
  /** Aborting kills ffmpeg. The run then rejects. */
  signal: AbortSignal;
}

/** Runs ffmpeg with arguments, never through a shell. Resolves when it ends well. */
export type FfmpegRunner = (
  command: string,
  args: readonly string[],
  run: FfmpegRun,
) => Promise<void>;

/** ffmpeg isn't installed, or not where it was said to be. */
export class FfmpegMissingError extends Error {
  override readonly name = 'FfmpegMissingError';
}

/** ffmpeg ran but failed. The message is its last error line, which may name the file. */
export class FfmpegFailedError extends Error {
  override readonly name = 'FfmpegFailedError';
}

const keptErrorChars = 2000;

export const spawnFfmpeg: FfmpegRunner = (command, args, { onOutput, signal }) =>
  new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(signal.reason as Error);
      return;
    }
    const child = spawn(command, args, { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
    let errors = '';
    const kill = () => {
      // On Windows any signal ends the process at once.
      child.kill('SIGKILL');
    };
    signal.addEventListener('abort', kill, { once: true });
    child.stdout.setEncoding('utf8').on('data', onOutput);
    child.stderr.setEncoding('utf8').on('data', (text: string) => {
      errors = (errors + text).slice(-keptErrorChars);
    });
    child.on('error', (error) => {
      signal.removeEventListener('abort', kill);
      if ('code' in error && error.code === 'ENOENT') {
        reject(new FfmpegMissingError(`${command} was not found`));
      } else reject(error);
    });
    child.on('close', (code) => {
      signal.removeEventListener('abort', kill);
      if (signal.aborted) reject(signal.reason as Error);
      else if (code === 0) resolve();
      else {
        const last = errors.trim().split(/\r?\n/).at(-1) ?? '';
        reject(new FfmpegFailedError(last || `${command} stopped with code ${String(code)}`));
      }
    });
  });
