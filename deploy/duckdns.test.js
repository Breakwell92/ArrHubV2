import { spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const script = join(import.meta.dirname, 'duckdns.sh');
const token = '01234567-89ab-cdef-0123-456789abcdef';

describe.skipIf(process.platform === 'win32')('duckdns.sh', () => {
  /** @type {string} */
  let dir;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'duckdns-'));
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  const dryRun = (/** @type {string[]} */ ...args) =>
    spawnSync('bash', [script, ...args, '--dry-run'], { encoding: 'utf8' });

  /** Runs the updater it would write, with a fake curl that gives this answer. */
  const update = (/** @type {string} */ answer) => {
    const { stdout } = dryRun('--name', 'arrhub-example');
    const body = /^== \S+\/update\n([\s\S]*?)\n\n== /m.exec(stdout)?.[1] ?? '';
    const bin = join(dir, 'bin');
    mkdirSync(bin, { recursive: true });
    const write = (/** @type {string} */ file, /** @type {string} */ text) => {
      writeFileSync(file, `${text}\n`);
      chmodSync(file, 0o755);
    };
    write(join(dir, 'update'), body);
    write(join(dir, 'token'), token);
    write(
      join(bin, 'curl'),
      `#!/usr/bin/env bash\necho "$@" >"${dir}/args"\ncat >"${dir}/stdin"\nprintf '${answer}'`,
    );
    const result = spawnSync('bash', [join(dir, 'update')], {
      encoding: 'utf8',
      env: {
        PATH: `${bin}:/usr/bin:/bin`,
        CREDENTIALS_DIRECTORY: dir,
        DUCKDNS_NAME: 'arrhub-example',
      },
    });
    const read = (/** @type {string} */ name) => readFileSync(join(dir, name), 'utf8');
    return { ...result, args: read('args'), stdin: read('stdin') };
  };

  it('updates the name over https, and keeps the token out of arguments and the log', () => {
    const { status, stdout, stderr, args, stdin } = update('OK\\n203.0.113.7\\n\\nUPDATED');
    expect(stderr).toBe('');
    expect(status).toBe(0);
    expect(stdout).toBe('arrhub-example.duckdns.org is 203.0.113.7 (UPDATED)\n');
    expect(stdin).toBe(
      `url = "https://www.duckdns.org/update?domains=arrhub-example&token=${token}&verbose=true"\n`,
    );
    expect(args).toContain('--ipv4');
    expect(args + stdout).not.toContain(token);
  });

  it('fails when DuckDNS says no', () => {
    const { status, stderr } = update('KO');
    expect(status).toBe(1);
    expect(stderr).toContain('Check the name and the token');
    expect(stderr).not.toContain(token);
  });

  it('takes the name with or without .duckdns.org', () => {
    for (const name of ['arrhub-example', 'arrhub-example.duckdns.org']) {
      expect(dryRun('--name', name).stdout).toContain('Environment=DUCKDNS_NAME=arrhub-example\n');
    }
  });

  it.each([
    ['another domain', ['--name', 'arrhub.example.com'], 'must be a plain DuckDNS name'],
    ['a name with settings in it', ['--name', 'a&token=b'], 'must be a plain DuckDNS name'],
    ['no name', [], '--name is needed'],
  ])('refuses %s', (_, args, message) => {
    const { status, stderr } = dryRun(...args);
    expect(status).toBe(1);
    expect(stderr).toContain(message);
  });

  it("doesn't repeat an argument it doesn't know, as it may be the token", () => {
    const { status, stderr } = dryRun('--name', 'arrhub-example', token);
    expect(status).toBe(1);
    expect(stderr).not.toContain(token);
  });
});
