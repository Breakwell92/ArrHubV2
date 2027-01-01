import { isKeyName, mayHoldSecret } from './torznab/secrets.js';

// Public trackers for magnet links built from a hash alone, from Prowlarr's MagnetLinkBuilder.cs
// (GPL-3.0). Clients with DHT find peers without them, but these help.
export const publicTrackers = [
  'http://tracker.opentrackr.org:1337/announce',
  'udp://open.demonii.com:1337/announce',
  'udp://open.stealth.si:80/announce',
  'udp://tracker.torrent.eu.org:451/announce',
  'udp://explodie.org:6969/announce',
  'udp://exodus.desync.com:6969/announce',
];

export interface SharedTorrent {
  /** The link's display name. */
  name: string;
  /** The magnet link it was downloaded with, if it was one. */
  magnetUri?: string | undefined;
  /** For a torrent that came as a file. */
  infoHash?: string | undefined;
}

/**
 * A magnet link that is safe to give to someone else. It is built anew from the torrent's hashes
 * and name, and keeps only those of its trackers that hold nothing like a personal key. Undefined
 * without a hash.
 */
export function shareableMagnet({ name, magnetUri, infoHash }: SharedTorrent): string | undefined {
  const given = new URLSearchParams(magnetUri?.replace(/^magnet:\?/i, ''));
  const named = (pattern: RegExp) =>
    [...given].filter(([key]) => pattern.test(key)).map(([, value]) => value);

  const topics = named(/^xt(?:\.\d+)?$/i).filter((topic) =>
    /^urn:(?:btih:(?:[0-9a-f]{40}|[a-z2-7]{32})|btmh:1220[0-9a-f]{64})$/i.test(topic),
  );
  if (topics.length === 0 && infoHash !== undefined) {
    // 64 characters is a version 2 hash, which has its own kind of topic.
    topics.push(infoHash.length === 64 ? `urn:btmh:1220${infoHash}` : `urn:btih:${infoHash}`);
  }
  if (topics.length === 0) return undefined;

  const own = named(/^tr(?:\.\d+)?$/i).filter(isPublicTracker);
  const trackers = own.length > 0 ? [...new Set(own)] : publicTrackers;
  return `magnet:?${[
    // Clients look for the topic as it is, so its colons stay.
    ...[...new Set(topics)].map((topic) => `xt=${topic}`),
    `dn=${encodeURIComponent(name)}`,
    ...trackers.map((tracker) => `tr=${encodeURIComponent(tracker)}`),
  ].join('&')}`;
}

/** A public tracker's address is a host and a plain path. Anything more could say who you are. */
function isPublicTracker(tracker: string): boolean {
  if (!/^(?:udp|https?|wss?):\/\//i.test(tracker) || !URL.canParse(tracker)) return false;
  const { username, password, search, hash, pathname } = new URL(tracker);
  if (username || password || search || hash || mayHoldSecret(tracker, [])) return false;
  return pathname
    .split('/')
    .every((part) => !isKeyName(part) && (part.length < 10 || /^announce(?:\.php)?$/i.test(part)));
}
