import type { NamingRequest } from '@arrhub/contracts';
import { discCount, placeOf } from './album.js';
import type { AlbumFacts } from './album.js';

// eslint-disable-next-line no-control-regex -- control characters are what it removes
const CONTROL = /[\u0000-\u001f\u007f]/g;
const RESERVED = /^(?:aux|com[1-9]|con|lpt[1-9]|nul|prn)(?=\.|$)/i;
const MAX_BYTES = 255;

const encoder = new TextEncoder();
const bytesOf = (text: string) => encoder.encode(text).length;
const segmenter = new Intl.Segmenter();

/** Keeps whole characters while the name fits in `bytes`. */
const fitBytes = (text: string, bytes: number): string => {
  if (bytesOf(text) <= bytes) return text;
  let result = '';
  for (const { segment } of segmenter.segment(text)) {
    if (bytesOf(result + segment) > bytes) break;
    result += segment;
  }
  return result;
};

/**
 * One folder or file name, safe on Windows and Linux: Radarr's replacements for the characters
 * Windows refuses, as in "AC/DC" becoming "AC+DC", and no reserved device names, control
 * characters, or dots and spaces at the ends. `extension` includes its dot.
 */
export const safeName = (name: string, extension = ''): string => {
  let result = name
    .replace(CONTROL, '')
    .replace(/: /g, ' - ')
    .replace(/:/g, '-')
    .replace(/[/\\]/g, '+')
    .replace(/\*/g, '-')
    .replace(/[<>?|"]/g, '')
    .replace(/\s{2,}/g, ' ');
  result = result.replace(RESERVED, (device) => `${device}_`);
  result = fitBytes(result.trim(), MAX_BYTES - bytesOf(extension));
  return result.replace(/^[ .]+/, '').replace(/[ .]+$/, '');
};

const pad = (number: number, width: number) => String(number).padStart(width, '0');

/**
 * Where an imported track goes inside the music root folder, with `/` between folders:
 * `Artist/Album (Year)/NN - Title.ext`. A track of an album with several discs starts with its
 * disc, as in `2-01 - Title.flac`, so the discs share a folder. A file the album has no track for
 * keeps its own name.
 */
export function buildMusicPath(request: NamingRequest, facts: AlbumFacts | undefined): string {
  const { item, release, file, episodes } = request;
  const artist = safeName(facts?.artist ?? release.music?.artist ?? '') || 'Unknown Artist';
  const { title, year } = item.title;
  const album =
    safeName(year === undefined ? title : `${title} (${String(year)})`) || 'Unknown Album';
  const extension = /\.[a-z0-9]{1,10}$/i.exec(file.path)?.[0].toLowerCase() ?? '';
  const own = (file.path.split('/').at(-1) ?? '').slice(
    0,
    extension === '' ? undefined : -extension.length,
  );

  const [episode] = episodes;
  let name: string;
  if (episode === undefined) {
    name = safeName(own, extension) || 'Track';
  } else {
    const { discNumber, trackNumber } = placeOf(episode, facts);
    const width = Math.max(2, String(item.episodes.length).length);
    const number =
      discCount(facts) > 1
        ? `${String(discNumber)}-${pad(trackNumber, width)}`
        : pad(trackNumber, width);
    name = safeName(`${number} - ${episode.title ?? own}`, extension) || number;
  }
  return [artist, album, `${name}${extension}`].join('/');
}
