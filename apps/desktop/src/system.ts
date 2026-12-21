// The parts of the computer the main process touches: files, programs and ports. The real versions
// are at the bottom; tests pass fakes, so nothing is downloaded, installed or started by a test.
import { spawn } from 'node:child_process';
import { mkdir, readFile, readdir, rename, rm, stat, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { dirname } from 'node:path';

export interface FileSystem {
  /** The file's text, or undefined when there is no such file. */
  readText(path: string): Promise<string | undefined>;
  /** Writes the whole file, making its folder first. A crash leaves the old file or the new one. */
  writeText(path: string, text: string): Promise<void>;
  exists(path: string): Promise<boolean>;
  mkdir(path: string): Promise<void>;
  /** Removes a file or a folder and everything in it. Missing is fine. */
  remove(path: string): Promise<void>;
  rename(from: string, to: string): Promise<void>;
  readdir(path: string): Promise<string[]>;
}

export interface RunResult {
  code: number | null;
  stdout: string;
  stderr: string;
}

export interface RunOptions {
  cwd?: string;
  env?: NodeJS.ProcessEnv;
}

/** Runs a program to the end. Never rejects for a non-zero exit; only when it can't start. */
export type RunCommand = (
  command: string,
  args: string[],
  options?: RunOptions,
) => Promise<RunResult>;

/** A long-running child process. */
export interface ChildHandle {
  readonly pid: number | undefined;
  onOutput(listener: (text: string) => void): void;
  /** Called once, when it has exited or failed to start. */
  onExit(listener: (code: number | null, error?: Error) => void): void;
  kill(signal?: NodeJS.Signals): void;
}

export type SpawnProcess = (command: string, args: string[], options: RunOptions) => ChildHandle;

export type IsPortFree = (port: number) => Promise<boolean>;

export const nodeFileSystem: FileSystem = {
  readText: async (path) => {
    try {
      return await readFile(path, 'utf8');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
      throw error;
    }
  },
  writeText: async (path, text) => {
    await mkdir(dirname(path), { recursive: true });
    const temporary = `${path}.${String(process.pid)}.tmp`;
    await writeFile(temporary, text, 'utf8');
    await rename(temporary, path);
  },
  exists: async (path) =>
    stat(path).then(
      () => true,
      () => false,
    ),
  mkdir: async (path) => {
    await mkdir(path, { recursive: true });
  },
  // Windows can hold a file for a moment after the process that used it exits.
  remove: (path) => rm(path, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }),
  rename: (from, to) => rename(from, to),
  readdir: (path) => readdir(path),
};

export const nodeRunCommand: RunCommand = (command, args, options = {}) =>
  new Promise((resolve, reject) => {
    const child = spawn(command, args, { ...options, windowsHide: true });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk) => (stdout += String(chunk)));
    child.stderr.on('data', (chunk) => (stderr += String(chunk)));
    child.on('error', reject);
    child.on('close', (code) => {
      resolve({ code, stdout, stderr });
    });
  });

export const nodeSpawnProcess: SpawnProcess = (command, args, options) => {
  const child = spawn(command, args, { ...options, windowsHide: true });
  const exitListeners: ((code: number | null, error?: Error) => void)[] = [];
  let exited = false;
  const exit = (code: number | null, error?: Error) => {
    if (exited) return;
    exited = true;
    for (const listener of exitListeners) {
      if (error) listener(code, error);
      else listener(code);
    }
  };
  child.on('error', (error) => {
    exit(null, error);
  });
  child.on('exit', (code) => {
    exit(code);
  });
  return {
    get pid() {
      return child.pid;
    },
    onOutput: (listener) => {
      child.stdout.on('data', (chunk) => {
        listener(String(chunk));
      });
      child.stderr.on('data', (chunk) => {
        listener(String(chunk));
      });
    },
    onExit: (listener) => {
      exitListeners.push(listener);
    },
    kill: (signal) => {
      child.kill(signal);
    },
  };
};

/** Whether nothing listens on the port, on any address or on 127.0.0.1. */
export const nodeIsPortFree: IsPortFree = async (port) => {
  const tryListen = (host?: string) =>
    new Promise<boolean>((resolve) => {
      const server = createServer();
      server.once('error', () => {
        resolve(false);
      });
      server.once('listening', () => {
        server.close(() => {
          resolve(true);
        });
      });
      if (host === undefined) server.listen(port);
      else server.listen(port, host);
    });
  return (await tryListen()) && (await tryListen('127.0.0.1'));
};
