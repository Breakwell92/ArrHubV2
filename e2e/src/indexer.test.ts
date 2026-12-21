import { afterAll, describe, expect, it } from 'vitest';
import { caps, feed, matches, startIndexer } from './indexer.js';
import type { Listing } from './indexer.js';

const listing = (name: string, category: number, hash: string): Listing => ({
  name,
  category,
  sizeBytes: 1_000_000,
  infoHash: hash.repeat(40),
  file: Buffer.from(`d4:info${name}e`),
});

const film = listing('Test.Film.2024.1080p.WEB-DL.H264-ARRHUB', 2040, 'a');
const anime = listing('[ArrHub] Test Anime - 01 (WEB 1080p x264 AAC)', 5070, 'b');
const show = listing('Test.Show.S01E01.1080p.WEB-DL.H264-ARRHUB', 5040, 'c');
const translated: Listing = {
  ...listing('[Subs] Kumo Relay - 01 (WEB 1080p) [English-translated]', 5070, 'd'),
  extraCategories: [100002],
  seeders: 120,
  details: '<div id="description">Audio: Japanese</div>',
};
const englishTranslated = { id: 100002, name: 'Anime - English-translated' };

describe('the fake indexer', () => {
  it('matches the words of a search and its categories', () => {
    const search = (query: string) => new URLSearchParams(query);
    expect(matches(film, search('t=search&q=Test%20Film%202024&cat=2000,2040'))).toBe(true);
    expect(matches(film, search('t=search&q=Test%20Film&cat=5000'))).toBe(false);
    expect(matches(film, search('t=search&q=Other%20Film'))).toBe(false);
    // Numbers are left to the server, so S01E01 and 01 both find the anime release.
    expect(matches(anime, search('t=tvsearch&q=Test%20Anime&season=1&ep=1&cat=5070'))).toBe(true);
    expect(matches(anime, search('t=search&q=Test%20Anime%20S01E01&cat=5000'))).toBe(true);
    expect(matches(show, search('t=search&cat=5000'))).toBe(true);
    // A site's own category, or the standard one beside it.
    expect(matches(translated, search('t=search&q=Kumo%20Relay&cat=100002'))).toBe(true);
    expect(matches(translated, search('t=search&q=Kumo%20Relay&cat=5070'))).toBe(true);
    expect(matches(translated, search('t=search&q=Kumo%20Relay&cat=2000'))).toBe(false);
  });

  it("lists the site's own categories beside the standard ones", () => {
    expect(caps()).not.toContain('100002');
    expect(caps([englishTranslated])).toContain(
      '<category id="100002" name="Anime - English-translated" />',
    );
  });

  it('writes a feed with the size, seeders and info hash', () => {
    const xml = feed([anime], 'http://127.0.0.1:1');
    expect(xml).toContain('<title>[ArrHub] Test Anime - 01 (WEB 1080p x264 AAC)</title>');
    expect(xml).toContain(`<enclosure url="http://127.0.0.1:1/download/${'b'.repeat(40)}.torrent"`);
    expect(xml).toContain('<torznab:attr name="size" value="1000000" />');
    expect(xml).toContain('<torznab:attr name="seeders" value="1" />');
    expect(xml).toContain(`<torznab:attr name="infohash" value="${'b'.repeat(40)}" />`);
    expect(xml).toContain(`<guid>http://127.0.0.1:1/details/${'b'.repeat(40)}</guid>`);
  });

  it('writes every category and the seeders it is given', () => {
    const xml = feed([translated], 'http://127.0.0.1:1');
    expect(xml).toContain('<category>5070</category><category>100002</category>');
    expect(xml).toContain('<torznab:attr name="category" value="100002" />');
    expect(xml).toContain('<torznab:attr name="seeders" value="120" />');
  });

  // The port range kept for this work's servers.
  const indexer = startIndexer([film, anime, show, translated], {
    port: 4560,
    categories: [englishTranslated],
  });
  afterAll(async () => {
    await (await indexer).close();
  });

  it('answers caps, searches and torrent downloads over HTTP', async () => {
    const { url } = await indexer;
    const text = async (path: string) => (await fetch(`${url}${path}`)).text();
    expect(await text('/api?t=caps')).toContain('<movie-search available="yes"');
    const found = await text('/api?t=movie&q=Test%20Film%202024&cat=2000');
    expect(found).toContain('Test.Film.2024');
    expect(found).not.toContain('Test Anime');
    const torrent = await fetch(`${url}/download/${'a'.repeat(40)}.torrent`);
    expect(torrent.headers.get('content-type')).toBe('application/x-bittorrent');
    expect(Buffer.from(await torrent.arrayBuffer())).toEqual(film.file);
    expect((await fetch(`${url}/download/${'f'.repeat(40)}.torrent`)).status).toBe(404);
    expect(await text('/api?t=music')).toContain('<error code="202"');
  });

  it('serves a details page where it has one', async () => {
    const { url } = await indexer;
    const page = await fetch(`${url}/details/${'d'.repeat(40)}`);
    expect(page.headers.get('content-type')).toContain('text/html');
    expect(await page.text()).toBe(translated.details);
    expect((await fetch(`${url}/details/${'a'.repeat(40)}`)).status).toBe(404);
    expect(await (await fetch(`${url}/api?t=caps`)).text()).toContain('Anime - English-translated');
  });
});
