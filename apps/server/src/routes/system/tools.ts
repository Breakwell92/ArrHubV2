import type { CheckResult } from '@arrhub/contracts';
import { ProbeMissingError, runProgram } from '@arrhub/media-files';
import type { ProbeRunner } from '@arrhub/media-files';

export type ToolName = 'ffmpeg' | 'ffprobe';
export type ToolChecks = Record<ToolName, CheckResult>;

export interface ToolOptions {
  /** By default ARRHUB_FFMPEG and ARRHUB_FFPROBE, or the name, found on the PATH. */
  commands?: Record<ToolName, string>;
  run?: ProbeRunner;
  timeoutMs?: number;
  /** How long a result is kept. */
  cacheMs?: number;
  now?: () => number;
}

const check = async (command: string, run: ProbeRunner, timeoutMs: number) => {
  try {
    // No shell, so the command is only ever a program's name or path.
    await run(command, ['-version'], timeoutMs);
    return { ok: true };
  } catch (error) {
    return {
      ok: false,
      message:
        error instanceof ProbeMissingError ? `${command} was not found` : `${command} failed`,
    };
  }
};

/** Whether ffmpeg and ffprobe run. Checked at most once per `cacheMs`. */
export const createToolChecks = ({
  commands = {
    ffmpeg: process.env.ARRHUB_FFMPEG ?? 'ffmpeg',
    ffprobe: process.env.ARRHUB_FFPROBE ?? 'ffprobe',
  },
  run = runProgram,
  timeoutMs = 5_000,
  cacheMs = 60_000,
  now = Date.now,
}: ToolOptions = {}): (() => Promise<ToolChecks>) => {
  let cached: { at: number; result: Promise<ToolChecks> } | undefined;
  return () => {
    if (cached && now() - cached.at < cacheMs) return cached.result;
    const result = (async () => {
      const [ffmpeg, ffprobe] = await Promise.all([
        check(commands.ffmpeg, run, timeoutMs),
        check(commands.ffprobe, run, timeoutMs),
      ]);
      return { ffmpeg, ffprobe };
    })();
    cached = { at: now(), result };
    return result;
  };
};
