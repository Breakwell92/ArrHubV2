// A Torznab indexer that offers a few fixed releases. It answers like Prowlarr, without a key.
import type { IncomingMessage, ServerResponse } from 'node:http';
import { listen } from './http.js';
import type { Running } from './http.js';

export interface Listing {
  name: string;
  category: number;
  sizeBytes: number;
  infoHash: string;
  /** The .torrent file. */
  file: Uint8Array;
  /** More of the indexer's category ids, such as a site's own one from 100000 up. */
  extraCategories?: readonly number[];
  /** The seeders the feed claims. 1 by default. */
  seeders?: number;
  /** The details page, as HTML, served at the item's guid. Without one that address is 404. */
  details?: string;
}

/** A category of the indexer's own, beside the standard ones, as Prowlarr lists Nyaa's. */
export interface SiteCategory {
  id: number;
  name: string;
}

export interface IndexerOptions {
  /** 0, the default, picks a free one. */
  port?: number;
  categories?: readonly SiteCategory[];
}

const escape = (text: string) =>
  text.replace(/[&<>"']/g, (char) => `&#${String(char.charCodeAt(0))};`);

export const caps = (
  categories: readonly SiteCategory[] = [],
): string => `<?xml version="1.0" encoding="UTF-8"?>
<caps>
  <server title="ArrHub e2e" />
  <limits default="100" max="100" />
  <searching>
    <search available="yes" supportedParams="q" />
    <tv-search available="yes" supportedParams="q,season,ep" />
    <movie-search available="yes" supportedParams="q" />
  </searching>
  <categories>
    <category id="2000" name="Movies"><subcat id="2040" name="Movies/HD" /></category>
    <category id="5000" name="TV">
      <subcat id="5040" name="TV/HD" />
      <subcat id="5070" name="TV/Anime" />
    </category>${categories
      .map(({ id, name }) => `\n    <category id="${String(id)}" name="${escape(name)}" />`)
      .join('')}
  </categories>
</caps>
`;

const words = (text: string) =>
  text
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);

/**
 * Whether a listing fits a search. Only the words of `q` count, not numbers such as S01E01 or 01,
 * so the server's own matching decides which episode a release is.
 */
export function matches(listing: Listing, query: URLSearchParams): boolean {
  const wanted = (query.get('cat') ?? '').split(',').filter(Boolean).map(Number);
  const own = categoriesOf(listing).flatMap((id) => [id, Math.floor(id / 1000) * 1000]);
  if (wanted.length > 0 && !wanted.some((id) => own.includes(id))) return false;
  const name = new Set(words(listing.name));
  return words(query.get('q') ?? '')
    .filter((word) => /^[a-z]+$/.test(word))
    .every((word) => name.has(word));
}

const categoriesOf = (listing: Listing): number[] => [
  listing.category,
  ...(listing.extraCategories ?? []),
];

export function feed(listings: readonly Listing[], origin: string): string {
  const items = listings.map((listing) => {
    const link = `${origin}/download/${listing.infoHash}.torrent`;
    const seeders = listing.seeders ?? 1;
    const attributes = [
      ...categoriesOf(listing).map((id) => ['category', id] as const),
      ['size', listing.sizeBytes],
      ['seeders', seeders],
      ['peers', seeders],
      ['infohash', listing.infoHash],
    ] as const;
    return [
      '<item>',
      `<title>${escape(listing.name)}</title>`,
      `<guid>${origin}/details/${listing.infoHash}</guid>`,
      `<link>${link}</link>`,
      `<pubDate>${new Date().toUTCString()}</pubDate>`,
      `<size>${String(listing.sizeBytes)}</size>`,
      ...categoriesOf(listing).map((id) => `<category>${String(id)}</category>`),
      `<enclosure url="${link}" length="${String(listing.file.length)}" type="application/x-bittorrent" />`,
      ...attributes.map(
        ([name, value]) => `<torznab:attr name="${name}" value="${String(value)}" />`,
      ),
      '</item>',
    ].join('');
  });
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<rss version="2.0" xmlns:torznab="http://torznab.com/schemas/2015/feed">',
    `<channel><title>ArrHub e2e</title>${items.join('')}</channel>`,
    '</rss>',
  ].join('\n');
}

/** Starts the indexer on this computer only. Its Torznab address is the returned url. */
export async function startIndexer(
  listings: readonly Listing[],
  { port = 0, categories = [] }: IndexerOptions = {},
): Promise<Running> {
  let origin = '';
  const send = (
    response: ServerResponse,
    status: number,
    type: string,
    body: string | Uint8Array,
  ) => {
    response.writeHead(status, { 'content-type': type });
    response.end(body);
  };
  const handle = (request: IncomingMessage, response: ServerResponse) => {
    const url = new URL(request.url ?? '/', origin);
    const torrent = /^\/download\/([0-9a-f]{40})\.torrent$/.exec(url.pathname);
    if (torrent) {
      const listing = listings.find(({ infoHash }) => infoHash === torrent[1]);
      if (listing) send(response, 200, 'application/x-bittorrent', listing.file);
      else send(response, 404, 'text/plain', 'No such torrent');
      return;
    }
    const details = /^\/details\/([0-9a-f]{40})$/.exec(url.pathname);
    if (details) {
      const page = listings.find(({ infoHash }) => infoHash === details[1])?.details;
      if (page) send(response, 200, 'text/html; charset=utf-8', page);
      else send(response, 404, 'text/plain', 'No details page');
      return;
    }
    if (url.pathname !== '/api') {
      send(response, 404, 'text/plain', 'Not found');
      return;
    }
    const kind = url.searchParams.get('t');
    if (kind === 'caps') {
      send(response, 200, 'application/xml', caps(categories));
    } else if (kind === 'search' || kind === 'movie' || kind === 'tvsearch') {
      const found = listings.filter((listing) => matches(listing, url.searchParams));
      send(response, 200, 'application/rss+xml', feed(found, origin));
    } else {
      const error =
        '<?xml version="1.0" encoding="UTF-8"?><error code="202" description="No such function" />';
      send(response, 200, 'application/xml', error);
    }
  };
  const running = await listen(handle, { port });
  origin = running.url;
  return running;
}
