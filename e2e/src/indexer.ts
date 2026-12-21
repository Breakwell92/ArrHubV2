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
}

const caps = `<?xml version="1.0" encoding="UTF-8"?>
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
    </category>
  </categories>
</caps>
`;

const escape = (text: string) =>
  text.replace(/[&<>"']/g, (char) => `&#${String(char.charCodeAt(0))};`);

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
  const categories = (query.get('cat') ?? '').split(',').filter(Boolean).map(Number);
  const parent = Math.floor(listing.category / 1000) * 1000;
  if (categories.length > 0 && !categories.some((id) => id === listing.category || id === parent)) {
    return false;
  }
  const name = new Set(words(listing.name));
  return words(query.get('q') ?? '')
    .filter((word) => /^[a-z]+$/.test(word))
    .every((word) => name.has(word));
}

export function feed(listings: readonly Listing[], origin: string): string {
  const items = listings.map((listing) => {
    const link = `${origin}/download/${listing.infoHash}.torrent`;
    const attributes = {
      category: listing.category,
      size: listing.sizeBytes,
      seeders: 1,
      peers: 1,
      infohash: listing.infoHash,
    };
    return [
      '<item>',
      `<title>${escape(listing.name)}</title>`,
      `<guid>${origin}/details/${listing.infoHash}</guid>`,
      `<link>${link}</link>`,
      `<pubDate>${new Date().toUTCString()}</pubDate>`,
      `<size>${String(listing.sizeBytes)}</size>`,
      `<category>${String(listing.category)}</category>`,
      `<enclosure url="${link}" length="${String(listing.file.length)}" type="application/x-bittorrent" />`,
      ...Object.entries(attributes).map(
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
export async function startIndexer(listings: readonly Listing[], port = 0): Promise<Running> {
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
    if (url.pathname !== '/api') {
      send(response, 404, 'text/plain', 'Not found');
      return;
    }
    const kind = url.searchParams.get('t');
    if (kind === 'caps') {
      send(response, 200, 'application/xml', caps);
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
