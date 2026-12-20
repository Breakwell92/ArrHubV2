// Checks an ArrHub install: Node 22, ffmpeg and ffprobe on the PATH, and that the server answers.
//
//   node check.js [http://127.0.0.1:4848]
//
// It waits up to 30 seconds for a server that is still starting. It exits with 1 if anything fails.
import { spawnSync } from 'node:child_process';

const url = (process.argv[2] ?? `http://127.0.0.1:${process.env.ARRHUB_PORT ?? '4848'}`).replace(
  /\/+$/,
  '',
);
let failed = false;
const report = (/** @type {boolean} */ ok, /** @type {string} */ what) => {
  console.log(`${ok ? 'ok  ' : 'FAIL'}  ${what}`);
  if (!ok) failed = true;
};

report(process.versions.node.startsWith('22.'), `Node ${process.versions.node} (needs 22)`);

for (const tool of ['ffmpeg', 'ffprobe']) {
  const result = spawnSync(tool, ['-version'], { encoding: 'utf8' });
  const found = result.status === 0 ? result.stdout.split('\n', 1)[0]?.trim() : undefined;
  report(found !== undefined, found ?? `${tool} is not on the PATH`);
}

let answer;
for (let tries = 0; tries < 30 && answer === undefined; tries++) {
  if (tries > 0) await new Promise((done) => setTimeout(done, 1000));
  answer = await fetch(`${url}/api/health`).catch(() => undefined);
}
report(
  answer?.ok === true,
  `${url}/api/health ${answer ? `answered ${String(answer.status)}` : 'did not answer'}`,
);

process.exitCode = failed ? 1 : 0;
