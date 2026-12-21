import { defineConfig } from 'vitest/config';

// The MCP usability eval's tests are in eval, outside src, where the shared setup doesn't look.
// The eval itself runs by hand (see packages/mcp/eval/README.md); only its tests run here.
const conditions = ['@arrhub/source', 'module', 'node', 'development|production'];

export default defineConfig({
  resolve: { conditions },
  ssr: { resolve: { conditions } },
  test: {
    name: '@arrhub/server',
    root: import.meta.dirname,
    include: ['{src,eval}/**/*.test.ts'],
    passWithNoTests: true,
    // As in the root config: the MCP SDK and @opentelemetry/api go through Vite.
    server: { deps: { inline: [/@opentelemetry\/api/, /@modelcontextprotocol\//] } },
  },
});
