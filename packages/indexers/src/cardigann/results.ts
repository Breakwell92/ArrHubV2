import {
  IndexerResultSchema,
  InfoHashSchema,
  type IndexerId,
  type IndexerResult,
} from '@arrhub/contracts';
import { isMagnet, isWebUrl } from '../torznab/http.js';
import { mayHoldSecret } from '../torznab/secrets.js';
import type { SiteCategory } from './categories.js';
import { readDate } from './dates.js';
import type { FieldDefinition } from './definition.js';
import { applyFilters } from './filters.js';
import { matchesSelector, selectValue, type Row } from './selectors.js';
import { render, type Value } from './template.js';
import { readCount, readSize } from './values.js';

// Public trackers for magnet links built from a hash alone, from Prowlarr's MagnetLinkBuilder.cs
// (GPL-3.0). Clients with DHT find peers without them, but these help.
const trackers = [
  'http://tracker.opentrackr.org:1337/announce',
  'udp://open.demonii.com:1337/announce',
  'udp://open.stealth.si:80/announce',
  'udp://tracker.torrent.eu.org:451/announce',
  'udp://explodie.org:6969/announce',
  'udp://exodus.desync.com:6969/announce',
];

export interface ResultContext {
  indexerId: IndexerId;
  /** The site's address, for links without a host. */
  siteLink: string;
  categories: readonly SiteCategory[];
  secrets: readonly string[];
}

/**
 * The fields of a row, in order, each one visible to the next as `.Result.name`. Undefined when a
 * field that isn't optional finds nothing: Cardigann skips such rows.
 */
export function readFields(
  row: Row,
  fields: readonly FieldDefinition[],
  variables: ReadonlyMap<string, Value>,
): Map<string, string> | undefined {
  const scope = new Map(variables);
  const values = new Map<string, string>();
  for (const field of fields) {
    let value = readField(row, field, scope);
    if (value === undefined && field.default !== undefined) value = render(field.default, scope);
    if (value === undefined) {
      if (!field.optional) return undefined;
      continue;
    }
    values.set(field.name, value);
    scope.set(`.Result.${field.name}`, value);
  }
  return values;
}

function readField(
  row: Row,
  field: FieldDefinition,
  scope: ReadonlyMap<string, Value>,
): string | undefined {
  let value: string | undefined;
  if (field.text !== undefined) {
    value = render(field.text, scope);
  } else {
    const selector = render(field.selector ?? '', scope);
    value = selectValue(row, selector, field.attribute);
    if (value === undefined) return undefined;
    if (field.case) {
      const found = value;
      const match = Object.entries(field.case).find(
        ([key]) => key === '*' || matchesSelector(row, key, found),
      );
      if (!match) return undefined;
      value = match[1];
    }
  }
  return applyFilters(value.trim(), field.filters, scope).trim();
}

/** The result a row's fields describe, or undefined without a name, a link or a size. */
export function toResult(
  fields: ReadonlyMap<string, string>,
  context: ResultContext,
): IndexerResult | undefined {
  const field = (name: string) => fields.get(name) || undefined;
  const title = field('title')?.replace(/\s+/g, ' ');
  if (!title) return undefined;

  const download = readLink(field('download'), context);
  const magnet = readLink(field('magnet'), context);
  const infoHash = readInfoHash(field('infohash')) ?? hashInMagnet(magnet ?? download ?? '');
  const downloadUrl = download ?? magnet ?? (infoHash && buildMagnet(infoHash, title));
  if (!downloadUrl) return undefined;

  const isSafe = (text: string) => !mayHoldSecret(text, context.secrets, infoHash);
  const details = readLink(field('details') ?? field('comments'), context);
  const detailsUrl =
    details !== undefined && isWebUrl(details) && details !== downloadUrl && isSafe(details)
      ? details
      : undefined;

  const seeders = readOptionalCount(field('seeders'));
  const peers = readOptionalCount(field('peers'));
  const leechers =
    readOptionalCount(field('leechers')) ??
    (peers !== undefined && seeders !== undefined && peers >= seeders
      ? peers - seeders
      : undefined);
  const publishDate = readDate(field('date') ?? '');
  const result = IndexerResultSchema.safeParse({
    releaseName: title,
    indexerId: context.indexerId,
    downloadUrl,
    sizeBytes: readSize(field('size') ?? ''),
    categories: readCategoryIds(field('category'), context.categories),
    attributes: readAttributes(fields),
    ...(detailsUrl !== undefined && { detailsUrl }),
    ...(infoHash !== undefined && { infoHash }),
    ...(seeders !== undefined && { seeders }),
    ...(leechers !== undefined && { leechers }),
    ...(publishDate !== undefined && { publishDate }),
  });
  return result.success ? result.data : undefined;
}

/** An http, https or magnet link, made whole against the site's address. No logins in it. */
function readLink(value: string | undefined, { siteLink }: ResultContext): string | undefined {
  if (value === undefined) return undefined;
  if (isMagnet(value)) return value;
  if (/^[a-z][a-z\d+.-]*:/i.test(value) && !isWebUrl(value)) return undefined;
  if (!URL.canParse(value, siteLink)) return undefined;
  const url = new URL(value, siteLink);
  if (url.username || url.password || !isWebUrl(url.href)) return undefined;
  return url.href;
}

const readOptionalCount = (text: string | undefined): number | undefined => {
  const value = text === undefined ? undefined : readCount(text);
  return value !== undefined && value >= 0 ? value : undefined;
};

function readInfoHash(text: string | undefined): string | undefined {
  const value = text?.trim().toLowerCase();
  // All zeros is TPB's way of saying there are no results.
  if (value === undefined || /^0+$/.test(value)) return undefined;
  return InfoHashSchema.safeParse(value).success ? value : undefined;
}

/** A version 1 hash, hex or base32, or a version 2 one after 1220, which names its kind. */
function hashInMagnet(link: string): string | undefined {
  if (!isMagnet(link) || !URL.canParse(link)) return undefined;
  const topics = new URL(link).searchParams.getAll('xt').join(' ');
  const match = /\burn:(?:btih:(?:([\da-f]{40})|([a-z2-7]{32}))|btmh:1220([\da-f]{64}))\b/i.exec(
    topics,
  );
  const hash = match?.[1] ?? (match?.[2] ? base32ToHex(match[2]) : match?.[3]);
  return readInfoHash(hash);
}

function base32ToHex(text: string): string {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  let value = 0n;
  for (const letter of text.toUpperCase()) value = value * 32n + BigInt(alphabet.indexOf(letter));
  return value.toString(16).padStart(40, '0');
}

function buildMagnet(infoHash: string, title: string): string {
  // Only version 1 hashes make a btih link.
  if (infoHash.length !== 40) return '';
  const parameters = new URLSearchParams([
    ['dn', title],
    ...trackers.map((tracker): [string, string] => ['tr', tracker]),
  ]);
  return `magnet:?xt=urn:btih:${infoHash}&${parameters.toString()}`;
}

/** The site's category ids, which can come comma separated, as ArrHub numbers them. */
function readCategoryIds(text: string | undefined, categories: readonly SiteCategory[]): number[] {
  const ids = (text ?? '').split(',').map((id) => id.trim());
  const numbers = categories
    .filter(({ siteId }) => ids.includes(siteId))
    .map(({ category }) => category.id);
  return [...new Set(numbers)];
}

/** Facts other parts may use. None of them is a link. */
function readAttributes(fields: ReadonlyMap<string, string>): Record<string, string[]> {
  const attributes: Record<string, string[]> = {};
  const imdb = /^(?:tt)?(\d{5,10})$/.exec(fields.get('imdbid') ?? fields.get('imdb') ?? '')?.[1];
  if (imdb) attributes.imdbid = [`tt${imdb.padStart(7, '0')}`];
  for (const name of ['grabs', 'files']) {
    const value = readOptionalCount(fields.get(name));
    if (value !== undefined) attributes[name] = [String(value)];
  }
  return attributes;
}
