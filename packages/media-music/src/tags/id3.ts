import { ofTotal } from './tags.js';
import type { TrackTags } from './tags.js';

// ID3v2.4: https://id3.org/id3v2.4.0-structure and https://id3.org/id3v2.4.0-frames, with
// MusicBrainz's ids as Picard writes them:
// https://picard-docs.musicbrainz.org/en/appendices/tag_mapping.html

const HEADER = 10;
const PADDING_BYTES = 1024;
const UTF8 = 3;
const MUSICBRAINZ_OWNER = 'http://musicbrainz.org';

/** Frames of ID3v2.3 that 2.4 replaced, as TYER by TDRC. They are dropped. */
const DEPRECATED = new Set([
  'EQUA',
  'IPLS',
  'RVAD',
  'TDAT',
  'TIME',
  'TORY',
  'TRDA',
  'TSIZ',
  'TYER',
]);
const TEXT_SET = new Set(['TALB', 'TDRC', 'TIT2', 'TPE1', 'TPE2', 'TPOS', 'TRCK']);
const TXXX_SET = new Map([
  ['releaseId', 'MusicBrainz Album Id'],
  ['releaseGroupId', 'MusicBrainz Release Group Id'],
  ['artistIds', 'MusicBrainz Artist Id'],
  ['albumArtistIds', 'MusicBrainz Album Artist Id'],
] as const);
const TXXX_OWNED = new Set([...TXXX_SET.values()].map((name) => name.toLowerCase()));

const encoder = new TextEncoder();
const latin1 = new TextDecoder('latin1');

const syncsafe = (value: number) => [
  (value >> 21) & 0x7f,
  (value >> 14) & 0x7f,
  (value >> 7) & 0x7f,
  value & 0x7f,
];
const fromSyncsafe = (bytes: Uint8Array, at: number) =>
  ((bytes[at] ?? 0) << 21) |
  ((bytes[at + 1] ?? 0) << 14) |
  ((bytes[at + 2] ?? 0) << 7) |
  (bytes[at + 3] ?? 0);
const fromUint32 = (bytes: Uint8Array, at: number) =>
  (((bytes[at] ?? 0) << 24) >>> 0) +
  ((bytes[at + 1] ?? 0) << 16) +
  ((bytes[at + 2] ?? 0) << 8) +
  (bytes[at + 3] ?? 0);

interface Frame {
  id: string;
  body: Uint8Array;
}

const concat = (parts: readonly Uint8Array[]) => {
  const result = new Uint8Array(parts.reduce((total, part) => total + part.length, 0));
  let offset = 0;
  for (const part of parts) {
    result.set(part, offset);
    offset += part.length;
  }
  return result;
};

/** A text frame of one or more values, in UTF-8, which 2.4 allows; values are split by a NUL. */
const textFrame = (id: string, values: readonly string[]): Frame => ({
  id,
  body: concat([Uint8Array.of(UTF8), encoder.encode(values.join('\0'))]),
});

const txxxFrame = (description: string, values: readonly string[]): Frame => ({
  id: 'TXXX',
  body: concat([Uint8Array.of(UTF8), encoder.encode(`${description}\0${values.join('\0')}`)]),
});

const ufidFrame = (owner: string, id: string): Frame => ({
  id: 'UFID',
  body: concat([encoder.encode(`${owner}\0`), encoder.encode(id)]),
});

/** The frames a track gets. */
export const id3Frames = (tags: TrackTags): Frame[] => {
  const ids = tags.musicbrainz ?? {};
  const frames: Frame[] = [
    textFrame('TIT2', [tags.title]),
    textFrame('TPE1', [tags.artist]),
    textFrame('TPE2', [tags.albumArtist]),
    textFrame('TALB', [tags.album]),
    textFrame('TRCK', [ofTotal(tags.trackNumber, tags.trackCount)]),
    textFrame('TPOS', [ofTotal(tags.discNumber, tags.discCount)]),
  ];
  if (tags.date !== undefined) frames.push(textFrame('TDRC', [tags.date]));
  for (const [key, description] of TXXX_SET) {
    const value = ids[key];
    const values = typeof value === 'string' ? [value] : [...(value ?? [])];
    if (values.length > 0) frames.push(txxxFrame(description, values));
  }
  if (ids.recordingId !== undefined) frames.push(ufidFrame(MUSICBRAINZ_OWNER, ids.recordingId));
  return frames;
};

/** The description of a TXXX frame, or the owner of a UFID frame, lower case. */
const labelOf = (frame: Frame): string => {
  const { body } = frame;
  if (frame.id === 'UFID') {
    const end = body.indexOf(0);
    return latin1.decode(body.subarray(0, end < 0 ? body.length : end)).toLowerCase();
  }
  const encoding = body[0];
  const text = body.subarray(1);
  if (encoding === 0 || encoding === UTF8) {
    const end = text.indexOf(0);
    const bytes = text.subarray(0, end < 0 ? text.length : end);
    return (encoding === 0 ? latin1.decode(bytes) : new TextDecoder().decode(bytes)).toLowerCase();
  }
  // UTF-16: the description ends at a pair of NULs on an even offset.
  let end = 0;
  while (end + 1 < text.length && !(text[end] === 0 && text[end + 1] === 0)) end += 2;
  // Encoding 1 starts with a byte order mark; 2 is big-endian without one.
  const bigEndian = encoding === 2 || (text[0] === 0xfe && text[1] === 0xff);
  return new TextDecoder(bigEndian ? 'utf-16be' : 'utf-16le')
    .decode(text.subarray(0, end))
    .replace(/^\uFEFF/, '')
    .toLowerCase();
};

/** Whether this writer replaces the frame: the same text frame, or MusicBrainz's ids. */
const replaced = (frame: Frame) => {
  if (TEXT_SET.has(frame.id) || DEPRECATED.has(frame.id)) return true;
  if (frame.id === 'TXXX') return TXXX_OWNED.has(labelOf(frame));
  if (frame.id === 'UFID') return labelOf(frame) === MUSICBRAINZ_OWNER;
  return false;
};

/**
 * The frames of the file's ID3v2.3 or 2.4 tag that can be carried over, and where its audio
 * starts. Frames that are compressed, encrypted or unsynchronised are dropped, as is all of a
 * 2.2 tag or one unsynchronised as a whole: their bytes can't be copied into a 2.4 tag as they are.
 */
const readTag = (file: Uint8Array): { frames: Frame[]; audioStart: number } => {
  if (latin1.decode(file.subarray(0, 3)) !== 'ID3' || file.length < HEADER) {
    return { frames: [], audioStart: 0 };
  }
  const version = file[3] ?? 0;
  const flags = file[5] ?? 0;
  const size = fromSyncsafe(file, 6);
  const footer = version === 4 && (flags & 0x10) !== 0 ? HEADER : 0;
  const audioStart = Math.min(file.length, HEADER + size + footer);
  if ((version !== 3 && version !== 4) || (flags & 0x80) !== 0) return { frames: [], audioStart };

  const end = HEADER + size;
  let offset = HEADER;
  if ((flags & 0x40) !== 0) {
    // The extended header: its size counts itself in 2.4, and doesn't in 2.3.
    offset += version === 4 ? fromSyncsafe(file, offset) : fromUint32(file, offset) + 4;
  }
  const frames: Frame[] = [];
  while (offset + HEADER <= end) {
    const id = latin1.decode(file.subarray(offset, offset + 4));
    if (!/^[A-Z0-9]{4}$/.test(id)) break; // padding
    const length = version === 4 ? fromSyncsafe(file, offset + 4) : fromUint32(file, offset + 4);
    const frameFlags = ((file[offset + 8] ?? 0) << 8) | (file[offset + 9] ?? 0);
    const start = offset + HEADER;
    if (start + length > end) break;
    // 2.3: compression, encryption, grouping. 2.4: grouping, compression, encryption,
    // unsynchronisation, data length.
    const encoded = version === 4 ? (frameFlags & 0x004f) !== 0 : (frameFlags & 0x00e0) !== 0;
    if (!encoded) frames.push({ id, body: file.subarray(start, start + length) });
    offset = start + length;
  }
  return { frames, audioStart };
};

/**
 * The MP3 file with an ID3v2.4 tag holding these tags. Its other frames, such as cover art,
 * lyrics and ReplayGain, are kept; an ID3v1 tag at the end is left as it is. Padding of 1 KiB
 * follows the frames.
 */
export function tagMp3(file: Uint8Array, tags: TrackTags): Uint8Array {
  const { frames: old, audioStart } = readTag(file);
  const frames = [...old.filter((frame) => !replaced(frame)), ...id3Frames(tags)];
  const encoded = frames.map(({ id, body }) =>
    concat([encoder.encode(id), Uint8Array.of(...syncsafe(body.length), 0, 0), body]),
  );
  const size = encoded.reduce((total, frame) => total + frame.length, 0) + PADDING_BYTES;
  if (size >= 1 << 28) throw new Error('ID3 tag too large');
  const header = Uint8Array.of(0x49, 0x44, 0x33, 4, 0, 0, ...syncsafe(size));
  return concat([header, ...encoded, new Uint8Array(PADDING_BYTES), file.subarray(audioStart)]);
}

/** The frames of the file's ID3v2 tag, as ids and text for text frames. For tests and checks. */
export function readId3(file: Uint8Array): { id: string; text?: string }[] {
  return readTag(file).frames.map((frame) => {
    if (!frame.id.startsWith('T') || frame.body[0] !== UTF8) return { id: frame.id };
    return { id: frame.id, text: new TextDecoder().decode(frame.body.subarray(1)) };
  });
}
