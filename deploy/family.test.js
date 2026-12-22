import { spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const script = join(import.meta.dirname, 'family.sh');

describe.skipIf(process.platform === 'win32')('family.sh', () => {
  /** @type {string} */
  let dir;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'family-'));
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  /**
   * Runs the script with --dry-run, with fake caddy, nft and ss first on the PATH.
   * @param {string[]} args
   * @param {{ version?: string, listening?: string }} fakes
   */
  const run = (args, { version = 'v2.11.9 h1:abc=', listening = '' } = {}) => {
    const bin = join(dir, 'bin');
    mkdirSync(bin, { recursive: true });
    const bodies = { caddy: `echo "${version}"`, nft: 'exit 0', ss: `echo -n "${listening}"` };
    for (const [name, body] of Object.entries(bodies)) {
      writeFileSync(join(bin, name), `#!/usr/bin/env bash\n${body}\n`);
      chmodSync(join(bin, name), 0o755);
    }
    return spawnSync('bash', [script, ...args, '--dry-run'], {
      encoding: 'utf8',
      env: { ...process.env, PATH: `${bin}:/usr/bin:/bin` },
    });
  };
  const domain = ['--domain', 'arrhub.example.com'];

  it('sends everything to the family entrance, and has no other destination', () => {
    const { status, stderr, stdout } = run(domain);
    expect(stderr).toBe('');
    expect(status).toBe(0);
    expect(stdout.match(/^\s*reverse_proxy .*$/gm)).toEqual(['\treverse_proxy 127.0.0.1:4849']);
    expect(stdout).toContain('https://arrhub.example.com {');
    expect(stdout).toContain('admin off');
    expect(stdout).toContain('Environment=ARRHUB_FAMILY_HOST=127.0.0.1');
    expect(stdout).not.toMatch(/file_server|\broot\b \*|:80\b/);
  });

  it("refuses Caddy's user every home and local address but the entrance", () => {
    const { stdout } = run(domain);
    const rules = stdout.slice(stdout.indexOf('chain output'), stdout.indexOf('[Unit]'));
    const lines = rules.split('\n').map((line) => line.trim());
    expect(
      lines.filter((line) => /^(ip|ip6|tcp|udp|meta l4proto|fib).*accept$/.test(line)),
    ).toEqual([
      'ip daddr 127.0.0.1 tcp dport 4849 accept',
      'meta l4proto { tcp, udp } th dport 53 accept',
      'tcp dport 443 accept',
    ]);
    const refused = lines.findIndex((line) => line.includes('192.168.0.0/16'));
    expect(refused).toBeGreaterThan(0);
    expect(refused).toBeLessThan(lines.indexOf('tcp dport 443 accept'));
    expect(lines).toContain('reject');
  });

  it('listens on the one port it is given', () => {
    const { stdout } = run([...domain, '--port', '9443']);
    expect(stdout).toContain('https_port 9443');
    expect(stdout).toContain('SocketBindDeny=any\nSocketBindAllow=tcp:9443\n');
  });

  it.each([
    ['a name with settings in it', ['--domain', 'a.example.com {\n}'], 'must be a plain name'],
    ['an address', ['--domain', '192.168.1.10'], 'must be a plain name'],
    ['no name', [], '--domain is needed'],
    ["ArrHub's own port", [...domain, '--port', '4849'], 'Choose another'],
    ['a port of the system', [...domain, '--port', '443'], '1024 to 65535'],
  ])('refuses %s', (_, args, message) => {
    const { status, stderr } = run(args);
    expect(status).toBe(1);
    expect(stderr).toContain(message);
  });

  it('refuses an old Caddy, and a port in use', () => {
    expect(run(domain, { version: '2.6.2' }).stderr).toContain('needs Caddy 2.10 or newer');
    expect(run(domain, { listening: 'LISTEN' }).stderr).toContain('already listening');
  });
});
