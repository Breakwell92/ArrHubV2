import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';

/** The server's version, from its package.json. The same from src/routes/system and dist/routes/system. */
export const readVersion = (): string =>
  z
    .object({ version: z.string().min(1) })
    .parse(JSON.parse(readFileSync(join(import.meta.dirname, '../../../package.json'), 'utf8')))
    .version;
