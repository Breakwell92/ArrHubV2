// Installs the latest release of ArrHub. arrhub-update.service runs it as root, when an admin asks
// for an update in the app. updates.sh sets that up.
//
// Whoever starts it chooses nothing: it takes no arguments and reads nothing ArrHub writes. It gets
// the latest release of one repository, checks it against the release's SHA256SUMS, never goes back
// to an older version, and then runs that release's own update.sh.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  createWriteStream,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';

const repo = 'Breakwell92/ArrHubV2';
const maxBytes = 500 * 1024 * 1024;
const headers = { 'user-agent': 'arrhub-update' };

const numbersOf = (/** @type {string} */ version) =>
  /^v?(\d+)\.(\d+)\.(\d+)(?:-|$)/.exec(version)?.slice(1).map(Number);

/**
 * The same rule as isNewer in apps/server/src/routes/update/release.ts, which this can't import.
 * @param {string} release
 * @param {string} running
 */
export const isNewer = (release, running) => {
  const theirs = numbersOf(release);
  const ours = numbersOf(running);
  if (!theirs || !ours) return false;
  const at = theirs.findIndex((number, index) => number !== ours[index]);
  return at >= 0 && (theirs[at] ?? 0) > (ours[at] ?? 0);
};

/** Runs a program, with its output in the journal. Returns the last line it wrote as an error. */
const runProgram = (/** @type {string} */ program, /** @type {string[]} */ args) => {
  const { status, stderr, error } = spawnSync(program, args, {
    cwd: '/',
    encoding: 'utf8',
    stdio: ['ignore', 'inherit', 'pipe'],
  });
  if (stderr) process.stderr.write(stderr);
  return { ok: status === 0, message: stderr?.trim().split('\n').at(-1) || error?.message };
};

/**
 * @param {{
 *   appDir?: string,
 *   stateDir?: string,
 *   fetch?: typeof globalThis.fetch,
 *   run?: typeof runProgram,
 * }} options
 */
export const updateToLatest = async ({
  appDir = '/opt/arrhub',
  stateDir = '/var/lib/arrhub-update',
  fetch = globalThis.fetch,
  run = runProgram,
} = {}) => {
  const work = join(stateDir, 'work');
  /** @type {string | undefined} */
  let version;
  /** The app reads this file, also while it is replaced. */
  const report = (/** @type {string} */ state, /** @type {string | undefined} */ message) => {
    const file = join(stateDir, 'status.json');
    const status = { state, at: new Date().toISOString(), version, message };
    writeFileSync(`${file}.new`, `${JSON.stringify(status)}\n`, { mode: 0o644 });
    renameSync(`${file}.new`, file);
    console.log([state, version, message].filter(Boolean).join(' '));
  };

  const get = async (/** @type {string} */ url, /** @type {number} */ timeoutMs) => {
    const response = await fetch(url, { headers, signal: AbortSignal.timeout(timeoutMs) });
    if (!response.ok) throw new Error(`GitHub answered ${String(response.status)} for ${url}`);
    return response;
  };

  try {
    report('downloading');
    const answer = await get(`https://api.github.com/repos/${repo}/releases/latest`, 30_000);
    const tag = /** @type {{ tag_name?: unknown }} */ (await answer.json()).tag_name;
    // It becomes part of paths and addresses, so it can be nothing but a version.
    if (typeof tag !== 'string' || !/^v\d+\.\d+\.\d+$/.test(tag)) {
      throw new Error('The latest release has no version');
    }
    const running = readFileSync(join(appDir, 'VERSION'), 'utf8').split('\n', 1)[0] ?? '';
    if (!isNewer(tag, running)) throw new Error(`${tag} is not newer than ${running}`);
    version = tag;
    report('downloading');

    const name = `arrhub-${tag}-linux-x64`;
    const file = `${name}.tar.gz`;
    const base = `https://github.com/${repo}/releases/download/${tag}`;
    const sums = await (await get(`${base}/SHA256SUMS`, 30_000)).text();
    const expected = sums
      .split('\n')
      .map((line) => /^([a-f\d]{64}) [ *](.+)$/.exec(line.trim()))
      .find((match) => match?.[2] === file)?.[1];
    if (expected === undefined) throw new Error(`SHA256SUMS doesn't list ${file}`);

    rmSync(work, { recursive: true, force: true });
    mkdirSync(work, { mode: 0o700 });
    const { body } = await get(`${base}/${file}`, 15 * 60_000);
    if (!body) throw new Error(`${file} is empty`);
    const hash = createHash('sha256');
    let bytes = 0;
    await pipeline(
      Readable.fromWeb(/** @type {import('node:stream/web').ReadableStream} */ (body)),
      new Transform({
        transform(chunk, _, done) {
          bytes += chunk.length;
          hash.update(chunk);
          done(bytes > maxBytes ? new Error(`${file} is too large`) : null, chunk);
        },
      }),
      createWriteStream(join(work, file)),
    );
    if (hash.digest('hex') !== expected) throw new Error(`${file} doesn't match SHA256SUMS`);

    report('installing');
    const unpacked = run('tar', ['-xzf', join(work, file), '--no-same-owner', '-C', work]);
    if (!unpacked.ok) throw new Error(`${file} could not be unpacked`);
    const inside = readFileSync(join(work, name, 'VERSION'), 'utf8').split('\n', 1)[0];
    if (inside !== tag) throw new Error(`${file} holds ${String(inside)}`);
    const installed = run('bash', [join(work, name, 'update.sh')]);
    if (!installed.ok) {
      throw new Error(installed.message?.replace(/^update\.sh: /, '') ?? 'update.sh failed');
    }
    report('done');
    return true;
  } catch (error) {
    report('failed', error instanceof Error ? error.message : String(error));
    return false;
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
};

if (process.argv[1] === import.meta.filename) {
  process.exitCode = (await updateToLatest()) ? 0 : 1;
}
