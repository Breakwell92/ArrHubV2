import { IndexerIdSchema } from '@arrhub/contracts';
import { describe, expect, it } from 'vitest';
import { builtInDefinitions } from './builtin.js';
import { CardigannIndexer } from './cardigann.js';

// Asks the real sites. Skipped unless ARRHUB_LIVE_INDEXERS is set by hand, to `all` or to ids
// such as `nyaasi,yts`. Never set it in CI.
const wanted = process.env.ARRHUB_LIVE_INDEXERS ?? '';
const indexerId = IndexerIdSchema.parse('123e4567-e89b-12d3-a456-426614174000');
const definitions = wanted ? await builtInDefinitions() : new Map<string, never>();
const ids = [...definitions.keys()].filter(
  (id) => wanted === 'all' || wanted.split(',').includes(id),
);

describe.skipIf(ids.length === 0)('live sites', () => {
  it.each(ids)('%s answers a test and a search', { timeout: 120_000 }, async (id) => {
    const definition = definitions.get(id);
    if (!definition) throw new Error(`no definition ${id}`);
    const indexer = new CardigannIndexer({ indexerId, definition });
    await indexer.test();
    const anime = ['nyaasi', 'nekobt', 'bangumi-moe'].includes(id);
    const results = await indexer.search(
      anime
        ? { mediaType: 'anime', kind: 'text', text: 'One Piece' }
        : { mediaType: 'film', kind: 'film', title: 'Night of the Living Dead', year: 1968 },
    );
    expect(results.length).toBeGreaterThan(0);
    const [first] = results;
    if (first?.detailsUrl) expect(await indexer.fetchDetails(first.detailsUrl)).not.toBe('');
  });
});
