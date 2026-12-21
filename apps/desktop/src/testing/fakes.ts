// Fakes for tests: a fetch that answers from a table, an in-memory file system and child processes
// that do nothing until told to. Nothing here touches the network or starts a program.
import { dirname } from 'node:path';
import type { Fetch } from '../server.js';
import type { ChildHandle, FileSystem, RunCommand, RunOptions, SpawnProcess } from '../system.js';

type Answer = Response | (() => Response) | Error;

/** Answers each URL from `routes`. Unknown URLs fail as if nothing listened. */
export const fakeFetch = (routes: Record<string, Answer>) => {
  const calls: string[] = [];
  const fetch = ((input: string | URL | Request) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    calls.push(url);
    const answer = routes[url];
    if (answer === undefined || answer instanceof Error) {
      return Promise.reject(answer ?? new TypeError('fetch failed'));
    }
    return Promise.resolve(typeof answer === 'function' ? answer() : answer.clone());
  }) as Fetch;
  return { fetch, calls };
};

export const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

export const healthy = () => json({ status: 'ok' });

export class MemoryFileSystem implements FileSystem {
  readonly files = new Map<string, string>();
  readonly dirs = new Set<string>();

  readText(path: string) {
    return Promise.resolve(this.files.get(path));
  }
  writeText(path: string, text: string) {
    this.dirs.add(dirname(path));
    this.files.set(path, text);
    return Promise.resolve();
  }
  exists(path: string) {
    return Promise.resolve(this.files.has(path) || this.dirs.has(path));
  }
  mkdir(path: string) {
    this.dirs.add(path);
    return Promise.resolve();
  }
  remove(path: string) {
    for (const set of [this.files, this.dirs] as const) {
      for (const key of set.keys()) {
        if (key === path || key.startsWith(`${path}/`) || key.startsWith(`${path}\\`)) {
          set.delete(key);
        }
      }
    }
    return Promise.resolve();
  }
  rename(from: string, to: string) {
    const move = (key: string) => (key === from ? to : to + key.slice(from.length));
    const inside = (key: string) =>
      key === from || key.startsWith(`${from}/`) || key.startsWith(`${from}\\`);
    for (const [key, value] of [...this.files]) {
      if (inside(key)) {
        this.files.delete(key);
        this.files.set(move(key), value);
      }
    }
    for (const key of [...this.dirs]) {
      if (inside(key)) {
        this.dirs.delete(key);
        this.dirs.add(move(key));
      }
    }
    return Promise.resolve();
  }
  readdir(path: string) {
    const names = new Set<string>();
    for (const key of [...this.files.keys(), ...this.dirs]) {
      if (key !== path && dirname(key) === path) names.add(key.slice(path.length + 1));
    }
    return Promise.resolve([...names]);
  }
}

export interface CommandCall {
  command: string;
  args: string[];
  options: RunOptions | undefined;
}

/** Records each command and answers with `answer`, exit code 0 by default. */
export const fakeRun = (
  answer: (call: CommandCall) => Partial<Awaited<ReturnType<RunCommand>>> | Error = () => ({}),
) => {
  const calls: CommandCall[] = [];
  const run: RunCommand = (command, args, options) => {
    const call = { command, args, options };
    calls.push(call);
    const result = answer(call);
    if (result instanceof Error) return Promise.reject(result);
    return Promise.resolve({ code: 0, stdout: '', stderr: '', ...result });
  };
  return { run, calls };
};

export class FakeChild implements ChildHandle {
  readonly signals: (NodeJS.Signals | undefined)[] = [];
  private readonly outputListeners: ((text: string) => void)[] = [];
  private readonly exitListeners: ((code: number | null, error?: Error) => void)[] = [];
  /** When set, a kill makes it exit with this code. */
  exitOnKill: number | null | undefined = null;

  constructor(readonly pid: number | undefined = 4242) {}

  onOutput(listener: (text: string) => void) {
    this.outputListeners.push(listener);
  }
  onExit(listener: (code: number | null, error?: Error) => void) {
    this.exitListeners.push(listener);
  }
  kill(signal?: NodeJS.Signals) {
    this.signals.push(signal);
    if (this.exitOnKill !== undefined) this.exit(this.exitOnKill);
  }
  write(text: string) {
    for (const listener of this.outputListeners) listener(text);
  }
  exit(code: number | null, error?: Error) {
    for (const listener of this.exitListeners.splice(0)) {
      if (error) listener(code, error);
      else listener(code);
    }
  }
}

export const fakeSpawn = (child = new FakeChild()) => {
  const calls: CommandCall[] = [];
  const spawn: SpawnProcess = (command, args, options) => {
    calls.push({ command, args, options });
    return child;
  };
  return { spawn, calls, child };
};
