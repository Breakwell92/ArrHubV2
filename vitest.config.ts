import { existsSync, readdirSync } from 'node:fs';
import { defineConfig } from 'vitest/config';

const root = import.meta.dirname;

// Read workspace packages from source, so tests need no build first.
const conditions = ['@arrhub/source', 'module', 'node', 'development|production'];

// One project per workspace package, named after it. A package that needs its own setup
// (jsdom, plugins) adds a vitest.config.ts, which is then used instead.
const packages = ['apps', 'packages'].flatMap((group) =>
  readdirSync(`${root}/${group}`).map((folder) => {
    const path = `${root}/${group}/${folder}`;
    if (existsSync(`${path}/vitest.config.ts`)) return `${path}/vitest.config.ts`;
    return {
      extends: true as const,
      test: { name: `@arrhub/${folder}`, root: path, include: ['src/**/*.test.ts'] },
    };
  }),
);

export default defineConfig({
  resolve: { conditions },
  ssr: { resolve: { conditions } },
  test: {
    passWithNoTests: true,
    // The 'module' condition picks @opentelemetry/api's ESM build, whose imports have no file
    // extensions, so Node can't load it. Vite can, so it and the MCP SDK that imports it go through Vite.
    server: { deps: { inline: [/@opentelemetry\/api/, /@modelcontextprotocol\//] } },
    projects: [
      ...packages,
      { extends: true, test: { name: 'tools', root: `${root}/tools`, include: ['**/*.test.js'] } },
      { extends: true, test: { name: 'deploy', root: `${root}/deploy`, include: ['*.test.js'] } },
    ],
  },
});
