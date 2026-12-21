import { spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir, userInfo } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const script = join(import.meta.dirname, 'qbittorrent.sh');
const user = userInfo().username;

/**
 * Runs the script with --dry-run, with fake qbittorrent-nox, pgrep and ss first on the PATH.
 * @param {string} dir
 * @param {string[]} args
 * @param {{ nox?: boolean, pgrep?: string, ss?: string }} fakes what the fakes find
 */
const run = (dir, args, { nox = true, pgrep = '', ss = '' } = {}) => {
  const bin = join(dir, 'bin');
  mkdirSync(bin, { recursive: true });
  const fake = (/** @type {string} */ name, /** @type {string} */ body) => {
    writeFileSync(join(bin, name), `#!/usr/bin/env bash\n${body}\n`);
    chmodSync(join(bin, name), 0o755);
  };
  if (nox) fake('qbittorrent-nox', 'exit 0');
  // pgrep gets the pattern as its last argument, so the fake checks it matches the command line.
  fake(
    'pgrep',
    pgrep ? `[[ ${JSON.stringify(pgrep)} =~ \${@: -1} ]] && echo 4242 && exit 0; exit 1` : 'exit 1',
  );
  fake('ss', ss ? `echo ${JSON.stringify(ss)}` : 'exit 0');
  return spawnSync('bash', [script, ...args, '--dry-run'], {
    encoding: 'utf8',
    env: { ...process.env, PATH: `${bin}:/usr/bin:/bin` },
  });
};

describe.skipIf(process.platform === 'win32')('qbittorrent.sh', () => {
  /** @type {string} */
  let dir;
  /** @type {string} */
  let profile;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'qbt-'));
    profile = join(dir, 'profile');
    mkdirSync(join(profile, 'qBittorrent', 'config'), { recursive: true });
    writeFileSync(
      join(profile, 'qBittorrent', 'config', 'qBittorrent.conf'),
      '[Preferences]\nWebUI\\Port=8090\nSession\\DefaultSavePath=/mnt/Downloads\n',
    );
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it('prints a service for the profile with its own Web UI port', () => {
    const result = run(dir, ['--user', user, '--profile', `${profile}/`]);
    expect(result.stderr).toBe('');
    expect(result.status).toBe(0);
    expect(result.stdout).toContain(`User=${user}`);
    expect(result.stdout).toContain(
      `--profile=${profile} --webui-port=8090 --confirm-legal-notice`,
    );
    expect(result.stdout).toContain('UMask=0002');
  });

  it('takes --port over the profile', () => {
    const result = run(dir, ['--user', user, '--profile', profile, '--port', '9091']);
    expect(result.stdout).toContain('--webui-port=9091');
  });

  it('says how to install qbittorrent-nox when it is missing', () => {
    const result = run(dir, ['--user', user, '--profile', profile], { nox: false });
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('sudo apt install qbittorrent-nox');
  });

  it('refuses a folder that is not a profile', () => {
    const result = run(dir, ['--user', user, '--profile', dir]);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('is not a qBittorrent profile');
  });

  it('refuses a profile another user owns', () => {
    const result = run(dir, ['--user', 'root', '--profile', profile]);
    if (user === 'root') return;
    expect(result.status).toBe(1);
    expect(result.stderr).toContain(`Give --user ${user}`);
  });

  it('refuses while another qBittorrent uses the profile', () => {
    const result = run(dir, ['--user', user, '--profile', profile], {
      pgrep: `/opt/qbittorrent --no-splash --profile=${profile}`,
    });
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('already running');
  });

  it('does not mistake a profile that only starts the same way', () => {
    const result = run(dir, ['--user', user, '--profile', profile], {
      pgrep: `/opt/qbittorrent --profile=${profile}-old`,
    });
    expect(result.status).toBe(0);
  });

  it('refuses when the port is taken', () => {
    const result = run(dir, ['--user', user, '--profile', profile], {
      ss: 'LISTEN 0 50 0.0.0.0:8090 0.0.0.0:*',
    });
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('port 8090');
  });

  it('refuses a port below 1024', () => {
    const result = run(dir, ['--user', user, '--profile', profile, '--port', '80']);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('1024 to 65535');
  });
});
