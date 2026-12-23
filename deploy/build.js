// Puts the built server and web UI in one folder that runs with `node server.js`. Run `pnpm -w build`
// first. From the repository root:
//
//   node deploy/build.js [--target linux-x64|win-x64] [--tarball] [--smoke]
//
// --target  adds the pinned Node runtime for that system, checked against nodejs.org's SHASUMS256.txt
// --tarball also packs the folder as a .tar.gz
// --smoke   starts the folder's server on a free port and checks that it answers, serves the web
//           UI and reports its status
//
// The folder is dist/release/arrhub-<version>[-<target>]. Set PNPM to the command that runs pnpm, if
// it isn't `pnpm`. Set RELEASE_VERSION to name the version; it is `git describe` otherwise. Windows
// keeps no executable bits, so install.sh sets them on the files that need them.
import { execFileSync, execSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';

const root = resolve(import.meta.dirname, '..');
const here = join(root, 'deploy');
const { values: options } = parseArgs({
  options: {
    target: { type: 'string' },
    tarball: { type: 'boolean', default: false },
    smoke: { type: 'boolean', default: false },
  },
});
const targets = ['linux-x64', 'win-x64'];
if (options.target !== undefined && !targets.includes(options.target)) {
  throw new Error(`--target must be one of ${targets.join(', ')}`);
}

const fail = (/** @type {string} */ message) => {
  console.error(message);
  process.exit(1);
};

for (const built of ['apps/server/dist/index.js', 'apps/web/dist/index.html']) {
  if (!existsSync(join(root, built))) fail(`${built} is missing. Run \`pnpm -w build\` first.`);
}

const describe = () => {
  try {
    return execFileSync('git', ['describe', '--tags', '--always', '--dirty'], { cwd: root })
      .toString()
      .trim();
  } catch {
    return 'dev';
  }
};
const version = process.env.RELEASE_VERSION || describe();
const nodeVersion = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).devEngines.runtime
  .version;
const name = ['arrhub', version, options.target].filter(Boolean).join('-');
const releaseDir = join(root, 'dist', 'release');
const out = join(releaseDir, name);

console.log(`Building ${name} with Node ${nodeVersion}`);
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });

// The server and only its production dependencies, as plain folders rather than links. better-sqlite3
// ships a prebuilt binary for each system, so the same node_modules works on Linux and Windows. Copied,
// so nothing in the folder is a hard link into pnpm's store.
const pnpm = process.env.PNPM ?? 'pnpm';
execSync(
  `${pnpm} --filter @arrhub/server deploy --prod --frozen-lockfile --node-linker hoisted --config.package-import-method=copy "${join(out, 'app')}"`,
  { cwd: root, stdio: 'inherit' },
);
for (const extra of [
  'src',
  'tsconfig.json',
  'tsconfig.build.json',
  'pnpm-lock.yaml',
  'pnpm-workspace.yaml',
  'node_modules/.bin',
  'node_modules/.pnpm',
]) {
  rmSync(join(out, 'app', extra), { recursive: true, force: true });
}
// The deployed manifest names this computer's folders. Node only needs the module type, and the
// server reads its version from here for System status and backups.
const serverManifest = {
  name: '@arrhub/server',
  version: version.replace(/^v/, ''),
  private: true,
  license: 'GPL-3.0-only',
  type: 'module',
};
writeFileSync(join(out, 'app', 'package.json'), `${JSON.stringify(serverManifest, null, 2)}\n`);

// The server looks for the web UI at web/dist beside its app folder.
cpSync(join(root, 'apps', 'web', 'dist'), join(out, 'web', 'dist'), { recursive: true });
for (const file of [
  'server.js',
  'check.js',
  'install.sh',
  'update.sh',
  'updates.sh',
  'update-latest.js',
  'qbittorrent.sh',
  'family.sh',
  'duckdns.sh',
  'family.md',
  'README.md',
]) {
  cpSync(join(here, file), join(out, file));
}
cpSync(join(root, 'LICENSE'), join(out, 'LICENSE'));
writeFileSync(
  join(out, 'package.json'),
  `${JSON.stringify({ name: 'arrhub', private: true, license: 'GPL-3.0-only', type: 'module' }, null, 2)}\n`,
);
writeFileSync(join(out, 'VERSION'), `${version}\nNode ${nodeVersion}\n`);

/** Downloads a file from nodejs.org, and fails unless it matches the published checksum. */
const downloadNode = async (/** @type {string} */ file) => {
  const base = `https://nodejs.org/dist/v${nodeVersion}`;
  const get = async (/** @type {string} */ path) => {
    const response = await fetch(`${base}/${path}`);
    if (!response.ok) fail(`${base}/${path} answered ${String(response.status)}`);
    return Buffer.from(await response.arrayBuffer());
  };
  const sums = (await get('SHASUMS256.txt')).toString('utf8');
  const expected = sums
    .split('\n')
    .map((line) => line.trim().split(/\s+/))
    .find(([, listed]) => listed === file)?.[0];
  if (expected === undefined) fail(`SHASUMS256.txt doesn't list ${file}`);
  const body = await get(file);
  const actual = createHash('sha256').update(body).digest('hex');
  if (actual !== expected) fail(`${file} has SHA-256 ${actual}, not ${String(expected)}`);
  console.log(`Downloaded ${file}, SHA-256 checked`);
  return body;
};

if (options.target === 'linux-x64') {
  const folder = `node-v${nodeVersion}-linux-x64`;
  const archive = join(releaseDir, `${folder}.tar.gz`);
  writeFileSync(archive, await downloadNode(`${folder}.tar.gz`));
  mkdirSync(join(out, 'node'));
  // Only the program and its licence: npm isn't needed to run the server. The paths are relative
  // because GNU tar reads C:\... as a remote host.
  execFileSync(
    'tar',
    [
      '-xzf',
      `${folder}.tar.gz`,
      '-C',
      `${name}/node`,
      '--strip-components=1',
      `${folder}/bin/node`,
      `${folder}/LICENSE`,
    ],
    { cwd: releaseDir },
  );
  rmSync(archive);
} else if (options.target === 'win-x64') {
  mkdirSync(join(out, 'node'));
  writeFileSync(join(out, 'node', 'node.exe'), await downloadNode('win-x64/node.exe'));
}

if (options.tarball) {
  execFileSync('tar', ['-czf', `${name}.tar.gz`, name], { cwd: releaseDir });
  console.log(`Packed dist/release/${name}.tar.gz`);
}

/** A port nothing listens on now. */
const freePort = () =>
  new Promise((done, failed) => {
    const server = createServer();
    server.on('error', failed);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      server.close(() => {
        done(typeof address === 'object' && address !== null ? address.port : 0);
      });
    });
  });

/** Starts the built server with an empty data folder, and checks the API and the web UI. */
const smoke = async () => {
  const hostTarget = `${process.platform === 'win32' ? 'win' : process.platform}-${process.arch}`;
  const node =
    options.target !== hostTarget
      ? process.execPath
      : join(out, 'node', process.platform === 'win32' ? 'node.exe' : 'bin/node');
  const port = String(await freePort());
  const dataDir = mkdtempSync(join(tmpdir(), 'arrhub-smoke-'));
  const env = { ...process.env, ARRHUB_DATA_DIR: dataDir, ARRHUB_HOST: '127.0.0.1' };
  delete env.ARRHUB_CONFIG;
  env.ARRHUB_PORT = port;
  const server = spawn(node, ['server.js'], { cwd: out, env, stdio: ['ignore', 'pipe', 'pipe'] });
  let output = '';
  server.stdout.on('data', (chunk) => (output += String(chunk)));
  server.stderr.on('data', (chunk) => (output += String(chunk)));
  const exited = new Promise((done) => server.on('exit', done));

  const url = `http://127.0.0.1:${port}`;
  let problem;
  try {
    let health;
    for (let tries = 0; tries < 60 && server.exitCode === null; tries++) {
      health = await fetch(`${url}/api/health`).catch(() => undefined);
      if (health) break;
      await new Promise((done) => setTimeout(done, 500));
    }
    if (!health?.ok) throw new Error('the server did not answer /api/health');
    const page = await fetch(`${url}/`, { headers: { accept: 'text/html' } });
    const html = await page.text();
    if (!page.ok || !html.toLowerCase().includes('<!doctype html')) {
      throw new Error('the server did not serve the web UI');
    }
    // System status reads the server's version from the release's own package.json.
    const status = await fetch(`${url}/api/system/status`);
    if (!status.ok) throw new Error(`/api/system/status answered ${status.status}`);
    console.log(`Smoke test passed: ${url} answers, serves the web UI and reports its status`);
  } catch (error) {
    problem = error instanceof Error ? error.message : String(error);
  } finally {
    server.kill();
    await exited;
    rmSync(dataDir, { recursive: true, force: true, maxRetries: 5 });
  }
  if (problem !== undefined) {
    console.error(output);
    fail(`Smoke test failed: ${problem}`);
  }
};

if (options.smoke) await smoke();
console.log(`Built dist/release/${name}`);
