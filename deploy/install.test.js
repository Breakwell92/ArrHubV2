import { spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const script = join(import.meta.dirname, 'install.sh');

/** install.sh's can_write function, cut out so it runs without root. */
const canWrite = (() => {
  const source = readFileSync(script, 'utf8');
  const match = /^can_write\(\) \{\n[\s\S]*?\n\}\n/m.exec(source);
  if (!match) throw new Error('install.sh has no can_write function');
  return match[0];
})();

/**
 * Runs can_write on a folder with fakes first on the PATH: setpriv and sudo that run their command
 * as this user, id and getent that answer for arrhub, and a /usr/bin/test that always says no, as
 * uutils' does for a folder writable only through a supplementary group.
 * @param {string} dir
 * @param {string} folder
 * @param {{ setpriv?: boolean }} options
 */
const run = (dir, folder, { setpriv = true } = {}) => {
  const bin = join(dir, 'bin');
  mkdirSync(bin, { recursive: true });
  const fake = (/** @type {string} */ name, /** @type {string} */ body) => {
    writeFileSync(join(bin, name), `#!/usr/bin/env bash\n${body}\n`);
    chmodSync(join(bin, name), 0o755);
  };
  // Both drop their own options and run the rest.
  if (setpriv) fake('setpriv', 'while [[ $1 == --* ]]; do shift; done; exec "$@"');
  fake('sudo', 'while [[ $1 == -* ]]; do shift 2; done; exec "$@"');
  fake('id', 'echo 972');
  fake('getent', 'echo "dan:x:1000:"');
  fake('test', 'exit 1');
  const body = `${canWrite}\ngroup=dan\n${setpriv ? '' : 'command() { [[ $2 != setpriv ]] && builtin command "$@"; }\n'}can_write "$1"`;
  return spawnSync('bash', ['-c', body, '_', folder], {
    encoding: 'utf8',
    env: { ...process.env, PATH: `${bin}:/usr/bin:/bin` },
  });
};

describe.skipIf(process.platform === 'win32')('install.sh can_write', () => {
  let dir = '';
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'arrhub-install-'));
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it('asks bash, not the test program, so a group-writable folder passes', () => {
    const folder = join(dir, 'media');
    mkdirSync(folder);
    expect(run(dir, folder).status).toBe(0);
  });

  it('does the same through sudo when there is no setpriv', () => {
    const folder = join(dir, 'media');
    mkdirSync(folder);
    expect(run(dir, folder, { setpriv: false }).status).toBe(0);
  });

  it('still refuses a folder that is not writable', () => {
    const folder = join(dir, 'media');
    mkdirSync(folder);
    chmodSync(folder, 0o555);
    // Root can write anywhere, so the check means nothing there.
    if (process.getuid?.() === 0) return;
    expect(run(dir, folder).status).not.toBe(0);
  });
});
