import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { createControl, LinuxServiceControl, ProcessControl } from './local-server.js';
import { FakeChild, fakeFetch, fakeRun, fakeSpawn, healthy } from './testing/fakes.js';

const install = {
  kind: 'process',
  dir: join('/data', 'arrhub'),
  version: 'v1',
  port: 4551,
} as const;
const health = 'http://127.0.0.1:4551/api/health';

/** A server that answers after `afterChecks` failed health checks. */
const answersAfter = (afterChecks: number) => {
  let checks = 0;
  return fakeFetch({
    [health]: () => {
      checks++;
      if (checks <= afterChecks) throw new TypeError('fetch failed');
      return healthy();
    },
  });
};

const processControl = (
  options: {
    platform?: NodeJS.Platform;
    afterChecks?: number;
    child?: FakeChild;
    readyTimeoutMs?: number;
  } = {},
) => {
  const spawned = fakeSpawn(options.child);
  const ran = fakeRun();
  const control = new ProcessControl({
    install,
    platform: options.platform ?? 'win32',
    env: { PATH: '/bin' },
    spawn: spawned.spawn,
    run: ran.run,
    fetch: answersAfter(options.afterChecks ?? 1).fetch,
    // A real, short pause, so a test can act while it waits.
    wait: () =>
      new Promise((resolve) => {
        setTimeout(resolve, 1);
      }),
    readyTimeoutMs: options.readyTimeoutMs ?? 5000,
    stopTimeoutMs: 1000,
  });
  const states: string[] = [];
  control.onChange((state) => states.push(state));
  return { control, spawned, ran, states };
};

describe('ProcessControl', () => {
  it("starts the release's own Node on the chosen port and waits until it answers", async () => {
    const { control, spawned, states } = processControl({ afterChecks: 3 });
    await control.start();
    expect(spawned.calls).toEqual([
      {
        command: join('/data', 'arrhub', 'node', 'node.exe'),
        args: ['server.js'],
        options: { cwd: install.dir, env: { PATH: '/bin', ARRHUB_PORT: '4551' } },
      },
    ]);
    expect(states).toEqual(['starting', 'running']);
    expect(control.state).toBe('running');
  });

  it('uses bin/node on Linux', async () => {
    const { control, spawned } = processControl({ platform: 'linux' });
    await control.start();
    expect(spawned.calls[0]?.command).toBe(join('/data', 'arrhub', 'node', 'bin', 'node'));
  });

  it('does not start a second copy when one already answers', async () => {
    const { control, spawned } = processControl({ afterChecks: 0 });
    await control.start();
    expect(spawned.calls).toEqual([]);
    expect(control.state).toBe('running');
    await control.stop();
    expect(control.state).toBe('running');
    expect(control.error).toMatch(/can't stop it/);
  });

  it('fails with its last output when it exits while starting', async () => {
    const child = new FakeChild();
    const { control, spawned } = processControl({
      child,
      afterChecks: Infinity,
      readyTimeoutMs: 600_000,
    });
    const starting = control.start();
    await vi.waitFor(() => {
      expect(spawned.calls).toHaveLength(1);
    });
    child.write('Listening failed\nError: EADDRINUSE\n');
    child.exit(1);
    await starting;
    expect(control.state).toBe('failed');
    expect(control.error).toBe(
      'The server stopped with code 1.\nListening failed\nError: EADDRINUSE',
    );
    expect(control.logs()).toEqual(['Listening failed', 'Error: EADDRINUSE']);
  });

  it('fails and stops it when it never answers', async () => {
    const child = new FakeChild();
    child.exitOnKill = 1;
    const { control } = processControl({ child, platform: 'linux', afterChecks: Infinity });
    await control.start();
    expect(control.state).toBe('failed');
    expect(control.error).toMatch(/didn't answer within 5 seconds/);
    expect(child.signals).toEqual(['SIGTERM']);
  });

  it('stops gently on Linux', async () => {
    const child = new FakeChild();
    child.exitOnKill = 0;
    const { control, states } = processControl({ child, platform: 'linux' });
    await control.start();
    await control.stop();
    expect(child.signals).toEqual(['SIGTERM']);
    expect(states).toEqual(['starting', 'running', 'stopping', 'stopped']);
  });

  it('kills by force on Linux when a gentle stop is ignored', async () => {
    const child = new FakeChild();
    child.exitOnKill = undefined;
    const { control } = processControl({ child, platform: 'linux' });
    await control.start();
    child.kill = (signal) => {
      child.signals.push(signal);
      if (signal === 'SIGKILL') child.exit(null);
    };
    await control.stop();
    expect(child.signals).toEqual(['SIGTERM', 'SIGKILL']);
    expect(control.state).toBe('stopped');
  });

  it('ends the process tree with taskkill on Windows', async () => {
    const child = new FakeChild(777);
    const { control, ran } = processControl({ child });
    await control.start();
    const stopping = control.stop();
    child.exit(1);
    await stopping;
    expect(ran.calls).toEqual([
      { command: 'taskkill', args: ['/pid', '777', '/t', '/f'], options: undefined },
    ]);
    expect(control.state).toBe('stopped');
  });

  it('reports a process that will not stop', async () => {
    const child = new FakeChild();
    child.exitOnKill = undefined;
    const { control } = processControl({ child, platform: 'linux' });
    await control.start();
    await control.stop();
    expect(control.state).toBe('failed');
    expect(control.error).toMatch(/did not stop/);
  });

  it('marks a crash after starting as failed', async () => {
    const child = new FakeChild();
    const { control } = processControl({ child });
    await control.start();
    child.exit(3);
    expect(control.state).toBe('failed');
    expect(control.error).toBe('The server stopped with code 3.');
  });
});

describe('LinuxServiceControl', () => {
  it('reads the state from systemctl and changes it through pkexec', async () => {
    let active = false;
    const { run, calls } = fakeRun(({ command, args }) => {
      if (command === 'pkexec') active = args[1] === 'start';
      return { code: command === 'systemctl' && !active ? 3 : 0 };
    });
    const control = new LinuxServiceControl(run);
    await control.refresh();
    expect(control.state).toBe('stopped');
    await control.start();
    expect(control.state).toBe('running');
    await control.stop();
    expect(control.state).toBe('stopped');
    expect(calls.map(({ command, args }) => [command, ...args].join(' '))).toEqual([
      'systemctl is-active --quiet arrhub',
      'pkexec systemctl start arrhub',
      'systemctl is-active --quiet arrhub',
      'pkexec systemctl stop arrhub',
      'systemctl is-active --quiet arrhub',
    ]);
  });

  it('says when the password prompt was dismissed', async () => {
    const { run } = fakeRun(({ command }) => ({ code: command === 'pkexec' ? 126 : 3 }));
    const control = new LinuxServiceControl(run);
    await control.start();
    expect(control.state).toBe('stopped');
    expect(control.error).toMatch(/cancelled at the password prompt/);
  });
});

it('createControl picks the control for the install', () => {
  const deps = {
    platform: 'linux' as const,
    env: {},
    spawn: fakeSpawn().spawn,
    run: fakeRun().run,
    fetch: fakeFetch({}).fetch,
  };
  expect(createControl(install, deps)).toBeInstanceOf(ProcessControl);
  expect(createControl({ kind: 'linux-service', version: 'v1', port: 4848 }, deps)).toBeInstanceOf(
    LinuxServiceControl,
  );
});
