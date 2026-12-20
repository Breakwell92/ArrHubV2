// Writes openapi.json from the built route definitions. In CI it fails instead when the committed
// file is out of date, because a build that fixed it there would hide the problem.
import { readFileSync, writeFileSync } from 'node:fs';
import { renderOpenApi } from '../dist/api/openapi.js';

const file = new URL('../openapi.json', import.meta.url);
const expected = renderOpenApi();

if (!process.env.CI) {
  writeFileSync(file, expected);
} else if (readFileSync(file, 'utf8').replaceAll('\r\n', '\n') !== expected) {
  console.error('openapi.json is out of date. Run `pnpm build` and commit it.');
  process.exit(1);
}
