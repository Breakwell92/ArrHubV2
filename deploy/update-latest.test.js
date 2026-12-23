import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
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
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { isNewer, updateToLatest } from './update-latest.js';

let dir = '';
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'arrhub-latest-'));
  mkdirSync(join(dir, 'app'));
  mkdirSync(join(dir, 'state'));
  vi.spyOn(console, 'log').mockReturnValue(undefined);
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const releases = 'https://github.com/Breakwell92/ArrHubV2/releases/download';
const tarball = Buffer.from('a release');
const sha256 = createHash('sha256').update(tarball).digest('hex');

/** @param {{ running?: string, tag?: string, sums?: string, holds?: string, updateFails?: string }} options */
const update = async ({
  running = 'v0.3.1-34-g90e28b8',
  tag = 'v0.4.0',
  sums = `${sha256}  arrhub-v0.4.0-linux-x64.tar.gz\n`,
  holds = 'v0.4.0',
  updateFails,
} = {}) => {
  writeFileSync(join(dir, 'app', 'VERSION'), `${running}\nNode 22\n`);
  /** @type {Record<string, () => Response>} */
  const answers = {
    'https://api.github.com/repos/Breakwell92/ArrHubV2/releases/latest': () =>
      Response.json({ tag_name: tag }),
    [`${releases}/v0.4.0/SHA256SUMS`]: () => new Response(sums),
    [`${releases}/v0.4.0/arrhub-v0.4.0-linux-x64.tar.gz`]: () => new Response(tarball),
  };
  /** @type {string[]} */
  const ran = [];
  const ok = await updateToLatest({
    appDir: join(dir, 'app'),
    stateDir: join(dir, 'state'),
    fetch: (url) => Promise.resolve(answers[String(url)]?.() ?? new Response('', { status: 404 })),
    run: (program, args) => {
      ran.push(program);
      if (program === 'bash') return { ok: updateFails === undefined, message: updateFails };
      const work = String(args.at(-1));
      expect(readFileSync(String(args[1]))).toEqual(tarball);
      const folder = join(work, 'arrhub-v0.4.0-linux-x64');
      mkdirSync(folder);
      writeFileSync(join(folder, 'VERSION'), `${holds}\n`);
      return { ok: true, message: undefined };
    },
  });
  const status = JSON.parse(readFileSync(join(dir, 'state', 'status.json'), 'utf8'));
  // Nothing is left behind but how it went.
  expect(readdirSync(join(dir, 'state'))).toEqual(['status.json']);
  return { ok, ran, status };
};

it('installs a newer release that matches its checksum', async () => {
  const { ok, ran, status } = await update();
  expect(ok).toBe(true);
  expect(ran).toEqual(['tar', 'bash']);
  expect(status).toEqual({ state: 'done', version: 'v0.4.0', at: expect.any(String) });
});

it.each([
  ['a release that is not newer', { running: 'v0.4.0' }, 'v0.4.0 is not newer than v0.4.0'],
  ['an older release', { running: 'v0.5.0' }, 'is not newer'],
  ['a tag that is not a version', { tag: 'v1.0.0/../../x' }, 'has no version'],
  [
    'another checksum',
    { sums: `${'0'.repeat(64)}  arrhub-v0.4.0-linux-x64.tar.gz` },
    "doesn't match",
  ],
  ['no checksum', { sums: `${sha256}  arrhub-v0.4.0-win-x64.tar.gz` }, "doesn't list"],
])('refuses %s, and runs nothing', async (_, options, message) => {
  const { ok, ran, status } = await update(options);
  expect(ok).toBe(false);
  expect(ran).toEqual([]);
  expect(status).toMatchObject({ state: 'failed', message: expect.stringContaining(message) });
});

it('refuses a tarball that holds another version', async () => {
  const { ran, status } = await update({ holds: 'v0.2.0' });
  expect(ran).toEqual(['tar']);
  expect(status.message).toContain('holds v0.2.0');
});

it('passes on why update.sh failed, without its name', async () => {
  const { status } = await update({
    updateFails: "update.sh: v0.4.0 didn't start, so ArrHub went back to v0.3.1.",
  });
  expect(status).toMatchObject({
    state: 'failed',
    version: 'v0.4.0',
    message: "v0.4.0 didn't start, so ArrHub went back to v0.3.1.",
  });
});

it('compares versions as the server does', () => {
  expect(isNewer('v0.3.1', 'v0.3.1-34-g90e28b8')).toBe(false);
  expect(isNewer('v0.3.2', 'v0.3.1-34-g90e28b8')).toBe(true);
  expect(isNewer('v0.10.0', 'v0.9.0')).toBe(true);
});

it('does nothing when it is only imported', () => {
  const script = join(import.meta.dirname, 'update-latest.js').replaceAll('\\', '/');
  const { status, stdout } = spawnSync(
    process.execPath,
    ['--input-type=module', '-e', `await import('file:///${script.replace(/^\//, '')}')`],
    { encoding: 'utf8' },
  );
  expect({ status, stdout }).toEqual({ status: 0, stdout: '' });
  expect(existsSync(join(dir, 'state', 'status.json'))).toBe(false);
});
