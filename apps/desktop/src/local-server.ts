// Starting and stopping the server this app installed. On Windows it is a child process of this
// app; on Linux it is the arrhub systemd service. Ported from v1's ManagedService
// (electron/main/services/serviceManager.ts): start, wait until it answers, stop gently and then
// by force, and keep the last lines of its output.
import { join } from 'node:path';
import { checkHealth, type Fetch } from './server.js';
import type { LocalInstall } from './settings.js';
import type { ChildHandle, RunCommand, SpawnProcess } from './system.js';

export type ControlState = 'stopped' | 'starting' | 'running' | 'stopping' | 'failed';

export interface ServerControl {
  readonly state: ControlState;
  /** Why the last start or stop failed. */
  readonly error: string | undefined;
  start(): Promise<void>;
  stop(): Promise<void>;
  onChange(listener: (state: ControlState) => void): void;
}

const maxLogLines = 300;
export const sleep = (ms: number) =>
  new Promise<void>((resolve) => {
    setTimeout(resolve, ms);
  });

abstract class Control implements ServerControl {
  state: ControlState = 'stopped';
  error: string | undefined;
  private readonly listeners = new Set<(state: ControlState) => void>();

  abstract start(): Promise<void>;
  abstract stop(): Promise<void>;

  onChange(listener: (state: ControlState) => void) {
    this.listeners.add(listener);
  }

  protected set(state: ControlState, error?: string) {
    this.state = state;
    this.error = error;
    for (const listener of this.listeners) listener(state);
  }
}

export interface ProcessControlDeps {
  install: Extract<LocalInstall, { kind: 'process' }>;
  platform: NodeJS.Platform;
  env: NodeJS.ProcessEnv;
  spawn: SpawnProcess;
  run: RunCommand;
  fetch: Fetch;
  wait?: (ms: number) => Promise<void>;
  /** How long a start may take before it counts as failed. */
  readyTimeoutMs?: number;
  /** How long a gentle stop may take before the process is ended by force. */
  stopTimeoutMs?: number;
}

/** The release's server.js, run with the release's own Node, while this app is open. */
export class ProcessControl extends Control {
  private child: ChildHandle | undefined;
  private exited: Promise<void> | undefined;
  private stopping = false;
  private readonly output: string[] = [];
  private readonly wait: (ms: number) => Promise<void>;

  constructor(private readonly deps: ProcessControlDeps) {
    super();
    this.wait = deps.wait ?? sleep;
  }

  get url() {
    return `http://127.0.0.1:${String(this.deps.install.port)}`;
  }

  /** The last lines the server wrote. Its full log is in its data folder. */
  logs(): readonly string[] {
    return this.output;
  }

  async start() {
    if (this.child || this.state === 'starting') return;
    const { install, platform } = this.deps;
    this.set('starting');
    // One left running by an earlier session, which this app can't stop.
    if ((await checkHealth(this.deps.fetch, this.url, 1500)).ok) {
      this.set('running');
      return;
    }
    const node = join(install.dir, 'node', platform === 'win32' ? 'node.exe' : join('bin', 'node'));
    const child = this.deps.spawn(node, ['server.js'], {
      cwd: install.dir,
      env: { ...this.deps.env, ARRHUB_PORT: String(install.port) },
    });
    this.child = child;
    this.stopping = false;
    child.onOutput((text) => {
      for (const line of text.split(/\r?\n/)) {
        if (line.trim() === '') continue;
        this.output.push(line);
        if (this.output.length > maxLogLines) this.output.shift();
      }
    });
    this.exited = new Promise((resolve) => {
      child.onExit((code, error) => {
        this.child = undefined;
        if (this.stopping) this.set('stopped');
        else {
          const tail = this.output.slice(-3).join('\n');
          const why = error
            ? `The server couldn't start: ${error.message}`
            : `The server stopped with code ${String(code)}.`;
          this.set('failed', tail === '' ? why : `${why}\n${tail}`);
        }
        resolve();
      });
    });

    const deadline = this.deps.readyTimeoutMs ?? 60_000;
    for (let waited = 0; waited < deadline && this.child === child; waited += 500) {
      if ((await checkHealth(this.deps.fetch, this.url, 1500)).ok) {
        this.set('running');
        return;
      }
      await this.wait(500);
    }
    if (this.child === child) {
      await this.stop();
      this.set('failed', `The server didn't answer within ${String(deadline / 1000)} seconds.`);
    }
  }

  async stop() {
    const child = this.child;
    if (!child) {
      if (this.state === 'running') {
        this.set(
          'running',
          `Something else started the server on port ${String(this.deps.install.port)}, so this app can't stop it.`,
        );
      }
      return;
    }
    this.stopping = true;
    this.set('stopping');
    const exited = this.exited ?? Promise.resolve();
    const timeout = this.deps.stopTimeoutMs ?? 10_000;
    const within = (ms: number) =>
      Promise.race([exited.then(() => true), this.wait(ms).then(() => false)]);
    // Windows has no gentle signal for a console process without a window, so it ends the
    // process and anything it started (ffmpeg) at once, as v1 did with taskkill /t /f.
    // SQLite's journal keeps the database whole either way.
    if (this.deps.platform !== 'win32') {
      child.kill('SIGTERM');
      if (await within(timeout)) return;
    }
    await this.forceKill(child);
    if (!(await within(5000))) {
      this.set('failed', `The server (process ${String(child.pid)}) did not stop.`);
    }
  }

  private async forceKill(child: ChildHandle) {
    if (this.deps.platform === 'win32' && child.pid !== undefined) {
      await this.deps.run('taskkill', ['/pid', String(child.pid), '/t', '/f']).catch(() => {
        child.kill();
      });
    } else {
      child.kill('SIGKILL');
    }
  }
}

/** The arrhub systemd service from deploy/install.sh. Starting and stopping it asks for the password. */
export class LinuxServiceControl extends Control {
  constructor(private readonly run: RunCommand) {
    super();
  }

  /** Reads whether the service is running. Needs no password. */
  async refresh() {
    const result = await this.run('systemctl', ['is-active', '--quiet', 'arrhub']).catch(
      () => undefined,
    );
    const state = result?.code === 0 ? 'running' : 'stopped';
    if (state !== this.state) this.set(state);
  }

  async start() {
    await this.systemctl('start', 'starting');
  }

  async stop() {
    await this.systemctl('stop', 'stopping');
  }

  private async systemctl(action: 'start' | 'stop', during: ControlState) {
    this.set(during);
    const result = await this.run('pkexec', ['systemctl', action, 'arrhub']).catch(
      (error: unknown) => ({ code: null, stdout: '', stderr: String(error) }),
    );
    await this.refresh();
    if (result.code !== 0) {
      this.set(
        this.state,
        result.code === 126 || result.code === 127
          ? `The ${action} was cancelled at the password prompt.`
          : `systemctl ${action} arrhub failed: ${result.stderr.trim()}`,
      );
    }
  }
}

export const createControl = (
  install: LocalInstall,
  deps: Omit<ProcessControlDeps, 'install'>,
): ServerControl =>
  install.kind === 'process'
    ? new ProcessControl({ ...deps, install })
    : new LinuxServiceControl(deps.run);
