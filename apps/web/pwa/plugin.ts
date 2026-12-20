import { createHash } from 'node:crypto';
import { readdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Plugin } from 'vite';

/** What the app needs to open. Other fonts are left out, as it doesn't use them itself. */
const isShellFile = (path: string) =>
  !path.endsWith('.html') &&
  path !== '/sw.js' &&
  (!/\.woff2?$/.test(path) || /\/ubuntu-latin-\d+-.*\.woff2$/.test(path));

/** Writes dist/sw.js, listing the files of this build. */
export const serviceWorker = (): Plugin => {
  let folder = '';
  return {
    name: 'arrhub-service-worker',
    apply: 'build',
    configResolved: ({ root, build }) => {
      folder = join(root, build.outDir);
    },
    closeBundle: async () => {
      const entries = await readdir(folder, { recursive: true, withFileTypes: true });
      const files = entries
        .filter((entry) => entry.isFile())
        .map((entry) => join(entry.parentPath, entry.name).slice(folder.length))
        .map((path) => path.replaceAll('\\', '/'))
        .filter(isShellFile)
        .sort();
      const template = await readFile(join(import.meta.dirname, 'service-worker.js'), 'utf8');
      // A change in any of them, or in the worker, is a new version.
      const hash = createHash('sha256').update(template);
      for (const path of ['/index.html', ...files]) hash.update(await readFile(folder + path));
      const script = template
        .replace('__VERSION__', hash.digest('hex').slice(0, 12))
        .replace('__FILES__;', `${JSON.stringify(files)};`);
      await writeFile(join(folder, 'sw.js'), script);
    },
  };
};
