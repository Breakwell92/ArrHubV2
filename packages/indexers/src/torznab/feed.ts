import {
  IndexerResultSchema,
  InfoHashSchema,
  PluginError,
  type IndexerId,
  type IndexerResult,
} from '@arrhub/contracts';
import type { XmlElement } from '@rgrove/parse-xml';
import { isMagnet, isWebUrl } from './http.js';
import { isKeyName, mayHoldSecret, secretsIn } from './secrets.js';
import { childOf, childrenOf, textOf, toInteger } from './xml.js';

// These have fields of their own.
const mappedAttributes = new Set([
  'size',
  'category',
  'infohash',
  'magneturl',
  'seeders',
  'leechers',
  'peers',
]);

export interface FeedContext {
  indexerId: IndexerId;
  /** For links without a host. */
  origin: string;
  secrets: readonly string[];
}

/** The results in a feed, without those that lack a name, a link or a size. */
export function readFeed(root: XmlElement, context: FeedContext): IndexerResult[] {
  const channel = childOf(root, 'channel');
  if (!channel) throw new PluginError('bad_response', 'the indexer did not send a list of results');
  return childrenOf(channel, 'item').flatMap((item) => readItem(item, context) ?? []);
}

// Which field to trust for what follows Sonarr's TorznabRssParser.cs and NewznabRssParser.cs
// (GPL-3.0), except that an enclosure's length is ignored: it can be the size of the torrent file.
function readItem(item: XmlElement, context: FeedContext): IndexerResult | undefined {
  const attributes = readAttributes(item);
  const first = (name: string) => attributes.get(name)?.[0];
  const link = readLink(textOf(item, 'link'), context);
  const magnet = readLink(first('magneturl'), context);
  const downloadUrl = readEnclosure(item, context) ?? magnet ?? link;
  if (downloadUrl === undefined) return undefined;

  const infoHash = readInfoHash(first('infohash'), magnet, downloadUrl, link);
  const secrets = [
    ...context.secrets,
    ...[downloadUrl, magnet, link].flatMap((url) => secretsIn(url ?? '')),
  ];
  const isSafe = (text: string) => !mayHoldSecret(text, secrets, infoHash);

  const guid = textOf(item, 'guid');
  const detailsUrl = [textOf(item, 'comments')?.replace(/#comments$/, ''), guid, link]
    .map((url) => readLink(url, context))
    .find((url) => url !== undefined && url !== downloadUrl && isWebUrl(url) && isSafe(url));
  const extras = [...attributes]
    .filter(([name]) => !mappedAttributes.has(name))
    .map(([name, values]) => [name, values.filter((value) => !isLink(value) && isSafe(value))])
    .filter(([, values]) => values?.length);

  const seeders = toInteger(first('seeders'));
  const leechers = toInteger(first('leechers')) ?? difference(toInteger(first('peers')), seeders);
  const publishDate = readDate(textOf(item, 'pubDate'));
  const keepGuid = guid !== undefined && guid !== downloadUrl && !isMagnet(guid) && isSafe(guid);
  const result = IndexerResultSchema.safeParse({
    releaseName: textOf(item, 'title'),
    indexerId: context.indexerId,
    downloadUrl,
    sizeBytes: toInteger(first('size')) ?? toInteger(textOf(item, 'size')),
    categories: readCategories(item, attributes),
    attributes: Object.fromEntries(extras) as unknown,
    ...(detailsUrl !== undefined && { detailsUrl }),
    ...(infoHash !== undefined && { infoHash }),
    ...(seeders !== undefined && { seeders }),
    ...(leechers !== undefined && { leechers }),
    ...(publishDate !== undefined && { publishDate }),
    ...(keepGuid && { guid }),
  });
  return result.success ? result.data : undefined;
}

/** The extra facts by lower-case name. Feeds can repeat them under torznab: and newznab:. */
function readAttributes(item: XmlElement): Map<string, string[]> {
  const found = new Map<string, string[]>();
  const add = (name: string, value: string | undefined) => {
    const trimmed = value?.trim();
    if (!trimmed) return;
    const values = found.get(name) ?? [];
    if (!values.includes(trimmed)) found.set(name, [...values, trimmed]);
  };
  for (const { attributes } of childrenOf(item, 'attr')) {
    const name = attributes.name?.trim().toLowerCase() ?? '';
    // "password" only says whether the files have one.
    const isSecret = isKeyName(name) && name !== 'password';
    if (/^[a-z][\w-]*$/.test(name) && !isSecret) add(name, attributes.value);
  }
  // Some sites send these as plain elements instead.
  for (const name of ['language', 'subs', 'files', 'grabs']) {
    if (found.has(name)) continue;
    for (const element of childrenOf(item, name)) add(name, element.text);
  }
  return found;
}

const isLink = (value: string): boolean => /:\/\/|magnet:|\bwww\./i.test(value);

/** An http, https or magnet link, with its host filled in when it starts with a slash. */
function readLink(value: string | undefined, { origin }: FeedContext): string | undefined {
  if (value === undefined) return undefined;
  if (value.startsWith('/') && URL.canParse(value, origin)) return new URL(value, origin).href;
  return isWebUrl(value) || isMagnet(value) ? value : undefined;
}

/** The torrent's link. The item's own link is often its details page. */
function readEnclosure(item: XmlElement, context: FeedContext): string | undefined {
  const enclosures = childrenOf(item, 'enclosure')
    .map(({ attributes }) => ({
      type: attributes.type ?? '',
      url: readLink(attributes.url?.trim(), context),
    }))
    .filter(({ type, url }) => url !== undefined && !type.includes('nzb'));
  return (enclosures.find(({ type }) => type.includes('bittorrent')) ?? enclosures[0])?.url;
}

function readInfoHash(
  attribute: string | undefined,
  ...links: readonly (string | undefined)[]
): string | undefined {
  const candidates = [attribute, ...links.map((link) => hashInMagnet(link ?? ''))];
  return candidates.find((hash) => InfoHashSchema.safeParse(hash).success)?.toLowerCase();
}

/** Version 1 hashes are hex or base32. A version 2 hash comes after 1220, which names its kind. */
function hashInMagnet(link: string): string | undefined {
  if (!isMagnet(link)) return undefined;
  const topics = new URL(link).searchParams.getAll('xt').join(' ');
  const match = /\burn:(?:btih:(?:([\da-f]{40})|([a-z2-7]{32}))|btmh:1220([\da-f]{64}))\b/i.exec(
    topics,
  );
  return match?.[1] ?? (match?.[2] ? base32ToHex(match[2]) : match?.[3]);
}

function base32ToHex(text: string): string {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  let value = 0n;
  for (const letter of text.toUpperCase()) value = value * 32n + BigInt(alphabet.indexOf(letter));
  return value.toString(16).padStart(40, '0');
}

function difference(peers: number | undefined, seeders: number | undefined): number | undefined {
  if (peers === undefined || seeders === undefined || peers < seeders) return undefined;
  return peers - seeders;
}

function readDate(text: string | undefined): string | undefined {
  if (text === undefined) return undefined;
  // Without a zone, Date.parse would use the server's own.
  const hasZone = /(?:[+-]\d\d:?\d\d|\dZ|UTC?|GMT|[ECMP][SD]T)$/i.test(text);
  const time = (hasZone ? [text] : [`${text}Z`, `${text} GMT`])
    .map((candidate) => Date.parse(candidate))
    .find((value) => !Number.isNaN(value));
  const iso = time === undefined ? '' : new Date(time).toISOString();
  // Years past 9999 are written longer, which the contract doesn't take.
  return iso.length === 24 ? iso : undefined;
}

/** Only numbers. Some sites also put the category's name in the element. */
function readCategories(item: XmlElement, attributes: Map<string, string[]>): number[] {
  const texts = [
    ...(attributes.get('category') ?? []),
    ...childrenOf(item, 'category').map((element) => element.text),
  ];
  const ids = texts.flatMap((text) => text.split(',')).map((text) => toInteger(text));
  return [...new Set(ids.filter((id) => id !== undefined))];
}
