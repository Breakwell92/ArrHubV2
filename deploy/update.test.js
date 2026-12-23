import { spawnSync } from 'node:child_process';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const source = readFileSync(join(import.meta.dirname, 'update.sh'), 'utf8');

// It runs in a folder of its own, with fakes for what needs root or systemd. The fake server
// answers when its VERSION doesn't say broken, and changes the database when it starts.
describe.skipIf(process.platform === 'win32')('update.sh', () => {
  let dir = '';
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'arrhub-update-'));
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  const executable = (/** @type {string} */ path, /** @type {string} */ body) => {
    writeFileSync(path, `#!/usr/bin/env bash\n${body}\n`);
    chmodSync(path, 0o755);
  };
  const release = (/** @type {string} */ path, /** @type {string} */ version) => {
    mkdirSync(join(path, 'node', 'bin'), { recursive: true });
    writeFileSync(join(path, 'VERSION'), `${version}\nNode 22\n`);
    writeFileSync(join(path, 'server.js'), '');
    writeFileSync(join(path, 'check.js'), '');
    executable(join(path, 'node/bin/node'), `! grep -q broken "${dir}/opt/VERSION"`);
  };

  /** @param {string} version @param {{ setpriv?: string }} fakes */
  const update = (
    version,
    { setpriv = 'while [[ $1 == --* ]]; do shift; done; exec "$@"' } = {},
  ) => {
    const bin = join(dir, 'bin');
    for (const folder of ['bin', 'data', 'units']) mkdirSync(join(dir, folder));
    release(join(dir, 'opt'), 'v1.0.0');
    writeFileSync(join(dir, 'data/arrhub.db'), 'old data');
    writeFileSync(join(dir, 'units/arrhub.service'), '');
    executable(
      join(bin, 'systemctl'),
      `echo "$*" >>"${dir}/calls"
       [[ $1 != start ]] || head -n 1 "${dir}/opt/VERSION" >"${dir}/data/arrhub.db-wal"`,
    );
    executable(join(bin, 'setpriv'), setpriv);
    executable(join(bin, 'chown'), 'exit 0');

    const folder = join(dir, `arrhub-${version}`);
    release(folder, version);
    const script = source
      .replace('app_dir=/opt/arrhub', `app_dir=${dir}/opt`)
      .replace('data_dir=/var/lib/arrhub', `data_dir=${dir}/data`)
      .replace('unit_file=/etc/systemd/system/', `unit_file=${dir}/units/`)
      .replace('answer_within=120', 'answer_within=1')
      .replace('[[ $EUID -eq 0 ]] ||', 'true ||');
    executable(join(folder, 'update.sh'), script);
    const result = spawnSync('bash', [join(folder, 'update.sh')], {
      encoding: 'utf8',
      env: { ...process.env, PATH: `${bin}:/usr/bin:/bin` },
    });
    const read = (/** @type {string} */ path) => readFileSync(join(dir, path), 'utf8');
    return { ...result, read, calls: read('calls').trim().split('\n').slice(1) };
  };

  it('replaces the program, and keeps a copy of the database', () => {
    const { status, stderr, read, calls } = update('v1.1.0');
    expect(stderr).toBe('');
    expect(status).toBe(0);
    expect(read('opt/VERSION')).toContain('v1.1.0');
    expect(calls).toEqual(['stop arrhub', 'start arrhub']);
    const [backup] = readdirSync(join(dir, 'data/backups'));
    expect(read(`data/backups/${String(backup)}/arrhub.db`)).toBe('old data');
    expect(existsSync(join(dir, 'opt.old'))).toBe(false);
  });

  it('puts the old program and database back when the new one does not answer', () => {
    const { status, stderr, read, calls } = update('v1.1.0-broken');
    expect(status).toBe(1);
    expect(stderr.trim().split('\n').at(-1)).toContain(
      "v1.1.0-broken didn't start, so ArrHub went back to v1.0.0",
    );
    expect(read('opt/VERSION')).toContain('v1.0.0');
    expect(calls).toEqual(['stop arrhub', 'start arrhub', 'stop arrhub', 'start arrhub']);
    expect(read('data/arrhub.db')).toBe('old data');
    // Written by the old version again, not left over from the new one.
    expect(read('data/arrhub.db-wal')).toBe('v1.0.0\n');
    expect(existsSync(join(dir, 'opt.new'))).toBe(false);
  });

  it('starts the old version again when the database can not be copied', () => {
    const { status, stderr, read, calls } = update('v1.1.0', { setpriv: 'exit 1' });
    expect(status).toBe(1);
    expect(stderr).toContain('v1.1.0 could not be installed, so ArrHub went back to v1.0.0');
    expect(read('opt/VERSION')).toContain('v1.0.0');
    expect(calls).toEqual(['stop arrhub', 'stop arrhub', 'start arrhub']);
  });
});

describe.skipIf(process.platform === 'win32')('updates.sh', () => {
  const run = (/** @type {string[]} */ ...args) =>
    spawnSync('bash', [join(import.meta.dirname, 'updates.sh'), ...args], { encoding: 'utf8' });

  it('runs one fixed program as root, and passes it nothing', () => {
    const { status, stdout } = run('--dry-run');
    expect(status).toBe(0);
    expect(stdout).toContain('PathChanged=/var/lib/arrhub/update-request\n');
    expect(stdout.match(/^Exec.*$/gm)).toEqual([
      'ExecStart=/opt/arrhub/node/bin/node /opt/arrhub/update-latest.js',
    ]);
    expect(stdout).not.toMatch(/^(Environment|User)/m);
  });

  it('refuses what it does not know', () => {
    expect(run('--now').stderr).toContain('unknown option --now');
  });
});
