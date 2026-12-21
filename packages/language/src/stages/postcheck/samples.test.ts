// Small Matroska files, built by hand, with different language tags. They hold track headers and
// no frames, which is all a language check reads. A tiny reader stands in for ffprobe where it
// isn't installed; where it is, the real one reads the same files.
import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { IndexerIdSchema, MediaInfoSchema } from '@arrhub/contracts';
import type {
  LanguageStageRelease,
  LanguageVerdict,
  MediaInfo,
  ReleaseId,
} from '@arrhub/contracts';
import { languageFrom, probeFile } from '@arrhub/media-files';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { LanguagePipeline } from '../../pipeline/pipeline.js';
import { DownloadedFileStage } from './postcheck-stage.js';
import type { FileProbe } from './postcheck-stage.js';

// --- Writing ---

interface Track {
  type: 'video' | 'audio' | 'subtitle';
  /** ISO 639-2, as Matroska stores it. Left out, Matroska means English. */
  language?: string;
}

const ids = {
  ebml: 0x1a45dfa3,
  ebmlVersion: 0x4286,
  ebmlReadVersion: 0x42f7,
  maxIdLength: 0x42f2,
  maxSizeLength: 0x42f3,
  docType: 0x4282,
  docTypeVersion: 0x4287,
  docTypeReadVersion: 0x4285,
  segment: 0x18538067,
  info: 0x1549a966,
  timestampScale: 0x2ad7b1,
  duration: 0x4489,
  muxingApp: 0x4d80,
  writingApp: 0x5741,
  tracks: 0x1654ae6b,
  trackEntry: 0xae,
  trackNumber: 0xd7,
  trackUid: 0x73c5,
  trackType: 0x83,
  codecId: 0x86,
  language: 0x22b59c,
  video: 0xe0,
  pixelWidth: 0xb0,
  pixelHeight: 0xba,
  audio: 0xe1,
  samplingFrequency: 0xb5,
  channels: 0x9f,
  bitDepth: 0x6264,
} as const;

const idBytes = (id: number): number[] => {
  const bytes: number[] = [];
  for (let value = id; value > 0; value = Math.floor(value / 256)) bytes.unshift(value % 256);
  return bytes;
};

const sizeBytes = (size: number): number[] => {
  if (size < 0x7f) return [0x80 | size];
  if (size < 0x3fff) return [0x40 | (size >> 8), size & 0xff];
  return [0x10, (size >> 16) & 0xff, (size >> 8) & 0xff, size & 0xff];
};

const element = (id: number, data: readonly number[]): number[] => [
  ...idBytes(id),
  ...sizeBytes(data.length),
  ...data,
];
const uint = (id: number, value: number) => element(id, value === 0 ? [0] : idBytes(value));
const text = (id: number, value: string) => element(id, [...Buffer.from(value, 'utf8')]);
const float = (id: number, value: number) => {
  const buffer = Buffer.alloc(8);
  buffer.writeDoubleBE(value);
  return element(id, [...buffer]);
};

const codecs = { video: 'V_MPEG4/ISO/AVC', audio: 'A_PCM/INT/LIT', subtitle: 'S_TEXT/UTF8' };
const trackTypes = { video: 1, audio: 2, subtitle: 0x11 };

function matroska(tracks: readonly Track[], durationSeconds = 1440): Uint8Array {
  const header = element(ids.ebml, [
    ...uint(ids.ebmlVersion, 1),
    ...uint(ids.ebmlReadVersion, 1),
    ...uint(ids.maxIdLength, 4),
    ...uint(ids.maxSizeLength, 8),
    ...text(ids.docType, 'matroska'),
    ...uint(ids.docTypeVersion, 4),
    ...uint(ids.docTypeReadVersion, 2),
  ]);
  const info = element(ids.info, [
    ...uint(ids.timestampScale, 1_000_000),
    ...float(ids.duration, durationSeconds * 1000),
    ...text(ids.muxingApp, 'arrhub-test'),
    ...text(ids.writingApp, 'arrhub-test'),
  ]);
  const entries = tracks.flatMap((track, index) =>
    element(ids.trackEntry, [
      ...uint(ids.trackNumber, index + 1),
      ...uint(ids.trackUid, index + 1),
      ...uint(ids.trackType, trackTypes[track.type]),
      ...text(ids.codecId, codecs[track.type]),
      ...(track.language === undefined ? [] : text(ids.language, track.language)),
      ...(track.type === 'video'
        ? element(ids.video, [...uint(ids.pixelWidth, 640), ...uint(ids.pixelHeight, 360)])
        : []),
      ...(track.type === 'audio'
        ? element(ids.audio, [
            ...float(ids.samplingFrequency, 48_000),
            ...uint(ids.channels, 2),
            ...uint(ids.bitDepth, 16),
          ])
        : []),
    ]),
  );
  const segment = element(ids.segment, [...info, ...element(ids.tracks, entries)]);
  return Uint8Array.from([...header, ...segment]);
}

// --- Reading, in place of ffprobe ---

interface Element {
  id: number;
  data: Uint8Array;
}

function* children(data: Uint8Array): Generator<Element> {
  let at = 0;
  while (at < data.length) {
    const first = data[at] ?? 0;
    const idLength = Math.clz32(first) - 23;
    let id = 0;
    for (let i = 0; i < idLength; i += 1) id = id * 256 + (data[at + i] ?? 0);
    at += idLength;
    const sizeFirst = data[at] ?? 0;
    const sizeLength = Math.clz32(sizeFirst) - 23;
    let size = sizeFirst & (0xff >> sizeLength);
    for (let i = 1; i < sizeLength; i += 1) size = size * 256 + (data[at + i] ?? 0);
    at += sizeLength;
    yield { id, data: data.subarray(at, at + size) };
    at += size;
  }
}

const find = (data: Uint8Array, id: number) => [...children(data)].find((e) => e.id === id)?.data;
const readUint = (data: Uint8Array | undefined) =>
  data ? data.reduce((value, byte) => value * 256 + byte, 0) : undefined;
const readText = (data: Uint8Array | undefined) =>
  data ? Buffer.from(data).toString('utf8') : undefined;
const readFloat = (data: Uint8Array | undefined) =>
  data ? Buffer.from(data).readDoubleBE() : undefined;

const codecNames: Record<string, string> = {
  'V_MPEG4/ISO/AVC': 'h264',
  'A_PCM/INT/LIT': 'pcm_s16le',
  'S_TEXT/UTF8': 'subrip',
};

const plain = ({
  index,
  codec,
  language,
}: {
  index: number;
  codec: string;
  language?: string;
}) => ({
  index,
  codec,
  ...(language && { language }),
});

/** What ffprobe would say about the track headers, through the same language mapping. */
function readMatroska(bytes: Uint8Array): MediaInfo {
  const segment = find(bytes, ids.segment);
  if (!segment) throw new Error('not Matroska');
  const info = find(segment, ids.info);
  const durationMs = info && readFloat(find(info, ids.duration));
  const tracks = [...children(find(segment, ids.tracks) ?? new Uint8Array())].map(
    (entry, index) => {
      const type = readUint(find(entry.data, ids.trackType));
      const codec = codecNames[readText(find(entry.data, ids.codecId)) ?? ''] ?? 'unknown';
      // Matroska's default language is English, as ffprobe reports it.
      const language = languageFrom(readText(find(entry.data, ids.language)) ?? 'eng');
      return { index, type, codec, ...(language && { language }) };
    },
  );
  return MediaInfoSchema.parse({
    container: 'mkv',
    durationSeconds: (durationMs ?? 0) / 1000,
    video: { codec: 'h264', width: 640, height: 360 },
    audio: tracks
      .filter(({ type }) => type === 2)
      .map((track) => ({ ...plain(track), channels: 2 })),
    subtitles: tracks.filter(({ type }) => type === 0x11).map(plain),
  });
}

const readerProbe: FileProbe = async (path) => readMatroska(new Uint8Array(await readFile(path)));

// --- The files ---

let folder: string;
const files = {
  englishDub: [
    { type: 'video' },
    { type: 'audio', language: 'jpn' },
    { type: 'audio', language: 'eng' },
    { type: 'subtitle', language: 'eng' },
  ],
  japaneseOnly: [
    { type: 'video' },
    { type: 'audio', language: 'jpn' },
    { type: 'subtitle', language: 'eng' },
  ],
  german: [{ type: 'video' }, { type: 'audio', language: 'ger' }],
  undetermined: [{ type: 'video' }, { type: 'audio', language: 'und' }],
  // No Language element: Matroska's default, English.
  noTag: [{ type: 'video' }, { type: 'audio' }],
} satisfies Record<string, Track[]>;
const pathOf = (name: keyof typeof files) => join(folder, `${name}.mkv`);

beforeAll(async () => {
  folder = await mkdtemp(join(tmpdir(), 'arrhub-postcheck-'));
  for (const [name, tracks] of Object.entries(files)) {
    await writeFile(join(folder, `${name}.mkv`), matroska(tracks));
  }
});
afterAll(async () => {
  await rm(folder, { recursive: true, force: true });
});

const release = (n: number): LanguageStageRelease => ({
  id: `0b5c3a52-8d0c-4c4e-9f0e-${String(n).padStart(12, '0')}` as ReleaseId,
  parsed: {} as LanguageStageRelease['parsed'],
  releaseName: '[Group] Sintel - 01 [1080p]',
  indexerId: IndexerIdSchema.parse('0b5c3a52-8d0c-4c4e-9f0e-3c6d3f2b1a01'),
  sizeBytes: 1,
  categories: [],
  attributes: {},
  createdAt: '2026-12-21T10:00:00.000Z',
});

async function judge(probe: FileProbe, paths: string[], n: number) {
  const verdicts = new Map<ReleaseId, LanguageVerdict>();
  const pipeline = new LanguagePipeline({
    stages: [new DownloadedFileStage({ probe })],
    store: {
      getVerdict: (id) => verdicts.get(id),
      saveVerdict: (id, verdict) => (verdicts.set(id, verdict), true),
    },
  });
  return pipeline.judge(release(n), {
    title: { mediaType: 'anime', title: 'Sintel' },
    preference: 'english_preferred',
    downloadedFiles: paths,
  });
}

describe('the sample files', () => {
  it('are small', () => {
    expect(matroska(files.englishDub).length).toBeLessThan(400);
  });

  it.each([
    ['englishDub', ['ja', 'en'], ['en'], 0.95],
    ['japaneseOnly', ['ja'], ['en'], 0.95],
    ['german', ['de'], [], 0.95],
    ['noTag', ['en'], [], 0.95],
  ] as const)('%s gives its tagged languages', async (name, audio, subtitles, confidence) => {
    const verdict = await judge(readerProbe, [pathOf(name)], 1);
    expect(verdict).toMatchObject({
      decidingStage: 'downloaded_file_check',
      audioLanguages: audio,
      subtitleLanguages: subtitles,
      confidence,
    });
  });

  it('says nothing about a file whose only audio is und, with no speech check', async () => {
    expect(await judge(readerProbe, [pathOf('undetermined')], 2)).toBeUndefined();
  });

  it('keeps only the languages every file of a pack has', async () => {
    const verdict = await judge(readerProbe, [pathOf('englishDub'), pathOf('japaneseOnly')], 3);
    expect(verdict).toMatchObject({ audioLanguages: ['ja'], subtitleLanguages: ['en'] });
  });
});

const installed = (program: string) => {
  try {
    execFileSync(program, ['-version'], { stdio: 'ignore', windowsHide: true });
    return true;
  } catch {
    return false;
  }
};

// Runs only where ffprobe is installed. CI and this PC may have none.
describe.runIf(installed('ffprobe'))('the real ffprobe on the sample files', () => {
  const realProbe: FileProbe = (path) => probeFile(path);

  it.each(['englishDub', 'japaneseOnly', 'german', 'undetermined', 'noTag'] as const)(
    'reads %s as the stand-in reader does',
    async (name) => {
      const real = await realProbe(pathOf(name));
      const stand = await readerProbe(pathOf(name));
      const languages = (info: MediaInfo) => ({
        audio: info.audio.map(({ language }) => language),
        subtitles: info.subtitles.map(({ language }) => language),
      });
      expect(languages(real)).toEqual(languages(stand));
    },
  );
});
