import type { TrackTags } from './tags.js';

// FLAC's format: https://xiph.org/flac/format.html, and Vorbis comment names as MusicBrainz
// Picard writes them: https://picard-docs.musicbrainz.org/en/appendices/tag_mapping.html

const MAGIC = 'fLaC';
const STREAMINFO = 0;
const PADDING = 1;
const VORBIS_COMMENT = 4;
const PADDING_BYTES = 1024;
const MAX_BLOCK = 0xff_ff_ff;

/** The Vorbis comments a track gets. Numbers are kept apart from their totals, as Picard does. */
export const vorbisComments = (tags: TrackTags): [string, string][] => {
  const ids = tags.musicbrainz ?? {};
  const fields: [string, string | undefined][] = [
    ['TITLE', tags.title],
    ['ARTIST', tags.artist],
    ['ALBUMARTIST', tags.albumArtist],
    ['ALBUM', tags.album],
    ['TRACKNUMBER', String(tags.trackNumber)],
    ['TRACKTOTAL', tags.trackCount === undefined ? undefined : String(tags.trackCount)],
    ['TOTALTRACKS', tags.trackCount === undefined ? undefined : String(tags.trackCount)],
    ['DISCNUMBER', String(tags.discNumber)],
    ['DISCTOTAL', tags.discCount === undefined ? undefined : String(tags.discCount)],
    ['TOTALDISCS', tags.discCount === undefined ? undefined : String(tags.discCount)],
    ['DATE', tags.date],
    ['MUSICBRAINZ_ALBUMID', ids.releaseId],
    ['MUSICBRAINZ_RELEASEGROUPID', ids.releaseGroupId],
    ['MUSICBRAINZ_TRACKID', ids.recordingId],
  ];
  const many: [string, readonly string[] | undefined][] = [
    ['MUSICBRAINZ_ARTISTID', ids.artistIds],
    ['MUSICBRAINZ_ALBUMARTISTID', ids.albumArtistIds],
  ];
  return [
    ...fields.flatMap(([name, value]): [string, string][] =>
      value === undefined || value === '' ? [] : [[name, value]],
    ),
    ...many.flatMap(([name, values]) =>
      (values ?? []).map((value): [string, string] => [name, value]),
    ),
  ];
};

/** Names this writer sets, so the file's own values for them are replaced. */
const written = (comments: readonly [string, string][]) => new Set(comments.map(([name]) => name));

const OWNED = new Set([
  'TITLE',
  'ARTIST',
  'ALBUMARTIST',
  'ALBUM ARTIST',
  'ALBUM',
  'TRACKNUMBER',
  'TRACKTOTAL',
  'TOTALTRACKS',
  'DISCNUMBER',
  'DISCTOTAL',
  'TOTALDISCS',
  'DATE',
  'YEAR',
  'MUSICBRAINZ_ALBUMID',
  'MUSICBRAINZ_RELEASEGROUPID',
  'MUSICBRAINZ_TRACKID',
  'MUSICBRAINZ_ARTISTID',
  'MUSICBRAINZ_ALBUMARTISTID',
]);

interface Block {
  type: number;
  body: Uint8Array;
}

const encoder = new TextEncoder();
const decoder = new TextDecoder();

const readBlocks = (file: Uint8Array): { blocks: Block[]; audioStart: number } => {
  if (decoder.decode(file.subarray(0, 4)) !== MAGIC) throw new Error('not a FLAC file');
  // An ID3v2 tag before "fLaC" is something FLAC doesn't allow, so it isn't handled.
  const blocks: Block[] = [];
  let offset = 4;
  for (;;) {
    if (offset + 4 > file.length) throw new Error('FLAC metadata runs past the end of the file');
    const header = file[offset] ?? 0;
    const length =
      ((file[offset + 1] ?? 0) << 16) | ((file[offset + 2] ?? 0) << 8) | (file[offset + 3] ?? 0);
    const start = offset + 4;
    if (start + length > file.length)
      throw new Error('FLAC metadata runs past the end of the file');
    blocks.push({ type: header & 0x7f, body: file.subarray(start, start + length) });
    offset = start + length;
    if ((header & 0x80) !== 0) break;
  }
  if (blocks[0]?.type !== STREAMINFO) throw new Error('FLAC file without its STREAMINFO block');
  return { blocks, audioStart: offset };
};

const readComments = (body: Uint8Array): { vendor: string; comments: string[] } => {
  const view = new DataView(body.buffer, body.byteOffset, body.byteLength);
  let offset = 0;
  const string = () => {
    const length = view.getUint32(offset, true);
    offset += 4;
    const text = decoder.decode(body.subarray(offset, offset + length));
    offset += length;
    return text;
  };
  const vendor = string();
  const count = view.getUint32(offset, true);
  offset += 4;
  const comments: string[] = [];
  for (let index = 0; index < count; index += 1) comments.push(string());
  return { vendor, comments };
};

const commentBlock = (vendor: string, comments: readonly string[]): Uint8Array => {
  const parts = [vendor, ...comments].map((text) => encoder.encode(text));
  const size = 4 + parts.reduce((total, part) => total + 4 + part.length, 0);
  const body = new Uint8Array(size);
  const view = new DataView(body.buffer);
  let offset = 0;
  const put = (part: Uint8Array) => {
    view.setUint32(offset, part.length, true);
    body.set(part, offset + 4);
    offset += 4 + part.length;
  };
  const [vendorBytes, ...commentBytes] = parts;
  put(vendorBytes ?? new Uint8Array());
  view.setUint32(offset, commentBytes.length, true);
  offset += 4;
  for (const part of commentBytes) put(part);
  return body;
};

/**
 * The FLAC file with these tags in its Vorbis comment, which is created when it has none. Its
 * other comments, such as ReplayGain, and its other blocks, such as pictures, are kept, and the
 * audio is untouched. Old padding is replaced by 1 KiB, so a later edit can fit in place.
 */
export function tagFlac(file: Uint8Array, tags: TrackTags): Uint8Array {
  const { blocks, audioStart } = readBlocks(file);
  const comments = vorbisComments(tags);
  const replaced = new Set([...OWNED, ...written(comments)]);
  const existing = blocks.find((block) => block.type === VORBIS_COMMENT);
  const old = existing ? readComments(existing.body) : { vendor: 'ArrHub', comments: [] };
  const kept = old.comments.filter((comment) => {
    const name = comment.split('=', 1)[0]?.toUpperCase() ?? '';
    return !replaced.has(name);
  });
  const comment: Block = {
    type: VORBIS_COMMENT,
    body: commentBlock(old.vendor, [
      ...kept,
      ...comments.map(([name, value]) => `${name}=${value}`),
    ]),
  };
  if (comment.body.length > MAX_BLOCK) throw new Error('FLAC tags too large for one block');

  const others = blocks.filter((block) => block.type !== VORBIS_COMMENT && block.type !== PADDING);
  const [streamInfo, ...rest] = others;
  const result: Block[] = [
    ...(streamInfo ? [streamInfo] : []),
    comment,
    ...rest,
    { type: PADDING, body: new Uint8Array(PADDING_BYTES) },
  ];

  const metadataSize = result.reduce((total, block) => total + 4 + block.body.length, 0);
  const audio = file.subarray(audioStart);
  const output = new Uint8Array(4 + metadataSize + audio.length);
  output.set(encoder.encode(MAGIC), 0);
  let offset = 4;
  result.forEach((block, index) => {
    const last = index === result.length - 1 ? 0x80 : 0;
    const length = block.body.length;
    output.set(
      [last | block.type, (length >> 16) & 0xff, (length >> 8) & 0xff, length & 0xff],
      offset,
    );
    output.set(block.body, offset + 4);
    offset += 4 + length;
  });
  output.set(audio, offset);
  return output;
}

/** The file's Vorbis comments, as NAME=value. For tests and checks. */
export function readFlacComments(file: Uint8Array): string[] {
  const { blocks } = readBlocks(file);
  const block = blocks.find(({ type }) => type === VORBIS_COMMENT);
  return block ? readComments(block.body).comments : [];
}
