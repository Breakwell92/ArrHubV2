import type { AttentionEntry, SearchRelease, ShortlistEntry } from '@arrhub/contracts';
import { dualAudio, unsure } from '@/features/language-verdict/fixtures';

/** Test data for the Needs attention screen's tests. */
const uuid = (kind: number, number: number) =>
  `${String(kind).padStart(8, '0')}-0000-4000-8000-${String(number).padStart(12, '0')}`;

export const itemId = (number: number) => uuid(11, number) as AttentionEntry['id'];
export const releaseId = (number: number) => uuid(4, number) as SearchRelease['id'];
const titleId = (number: number) => uuid(1, number) as SearchRelease['titleId'];
export const gigabyte = 1_000_000_000;

export const release = (
  number: number,
  name: string,
  overrides: Partial<SearchRelease> = {},
): SearchRelease => ({
  id: releaseId(number),
  titleId: titleId(1),
  releaseName: name,
  parsed: {
    rawTitle: name,
    alternativeTitles: [],
    seasons: [],
    episodes: [],
    absoluteEpisodes: [],
    complete: false,
    audioLanguages: [],
    subtitleLanguages: [],
    languageTokens: [],
    proper: false,
    repack: false,
  },
  indexerId: uuid(14, 1) as SearchRelease['indexerId'],
  sizeBytes: 1.4 * gigabyte,
  seeders: 88,
  createdAt: '2026-12-20T09:00:00.000Z',
  ...overrides,
});

export const offer = (
  found: SearchRelease,
  score: number,
  overrides: Partial<ShortlistEntry> = {},
): ShortlistEntry => ({
  releaseId: found.id,
  score,
  reasons: [],
  meetsRequirements: true,
  sizeBytes: found.sizeBytes,
  ...(found.seeders !== undefined && { seeders: found.seeders }),
  ...overrides,
});

export const entry = (
  number: number,
  kind: AttentionEntry['kind'],
  overrides: Partial<AttentionEntry> = {},
): AttentionEntry => ({
  id: itemId(number),
  titleId: titleId(number),
  titleName: `Title ${String(number)}`,
  kind,
  message: `Message ${String(number)}`,
  offers: [],
  releases: [],
  resolved: false,
  createdAt: `2026-12-20T10:${String(number).padStart(2, '0')}:00.000Z`,
  updatedAt: `2026-12-20T10:${String(number).padStart(2, '0')}:00.000Z`,
  ...overrides,
});

const web = release(1, 'Flow.2024.2160p.WEB-DL.DDP5.1.H.265-GRP', {
  sizeBytes: 23.5 * gigabyte,
  maxSizeBytes: 20 * gigabyte,
  seeders: 41,
});
const remux = release(2, 'Flow.2024.1080p.BluRay.REMUX.AVC-GRP', {
  sizeBytes: 18 * gigabyte,
  maxSizeBytes: 20 * gigabyte,
  seeders: 9,
});

export const nothingMeets = entry(1, 'nothing_meets_requirements', {
  titleName: 'Flow',
  message:
    'None of the 9 releases found meets the requirements. The nearest are offered. The Remux looks nearly as good.',
  offers: [
    offer(remux, 58, { meetsRequirements: false }),
    offer(web, 60, { meetsRequirements: false }),
  ],
  releases: [web, remux],
});

export const shortlist = Array.from({ length: 10 }, (_, index) =>
  release(10 + index, `[Group${String(index)}] Frieren - 06 [1080p]`, {
    verdict: index === 9 ? unsure : dualAudio,
  }),
);

export const aiUnreachable = entry(2, 'ai_unreachable', {
  titleName: 'Frieren',
  message: 'No AI answered, so the shortlist waits for a choice',
  offers: shortlist.map((found, index) => offer(found, 90 - index)),
  releases: shortlist,
});

const unsureRelease = release(30, '[Judas] Dandadan - S01E03 [1080p][Dual-Audio]', {
  verdict: unsure,
});
export const lowConfidence = entry(3, 'low_confidence', {
  titleName: 'Dandadan',
  confidence: 0.58,
  releaseId: unsureRelease.id,
  verdict: unsure,
  offers: [offer(unsureRelease, 70)],
  releases: [unsureRelease],
});

export const failedCheck = entry(4, 'failed_check', {
  titleName: 'Dandadan',
  message: 'The file has only Japanese audio, but its name promised Dual Audio.',
  releaseId: unsureRelease.id,
  verdict: unsure,
  releases: [unsureRelease],
});

/** Found by the library scan: a file already in the library, with no release or download. */
export const libraryMismatch = entry(6, 'library_mismatch', {
  titleName: 'Frieren',
  message:
    "2 files in the library don't meet the language preference. S01E03: the file has Japanese audio and English subtitles, but English audio is wanted",
  verdict: unsure,
});

/** About the server, so about no title. */
export const vpnFailed: AttentionEntry = {
  id: itemId(5),
  kind: 'vpn_check_failed',
  message: 'qBittorrent is not bound to wg0',
  offers: [],
  releases: [],
  resolved: false,
  createdAt: '2026-12-20T10:05:00.000Z',
  updatedAt: '2026-12-20T10:05:00.000Z',
};

export const indexerFailing: AttentionEntry = {
  id: itemId(9),
  kind: 'indexer_failing',
  indexerId: uuid(14, 2) as NonNullable<AttentionEntry['indexerId']>,
  message: 'RuTor has failed 3 times in a row: no answer within 60s',
  offers: [],
  releases: [],
  resolved: false,
  createdAt: '2026-12-20T10:06:00.000Z',
  updatedAt: '2026-12-20T10:06:00.000Z',
};

export const mediaFolderMissing: AttentionEntry = {
  id: itemId(10),
  kind: 'media_folder_missing',
  message:
    'Choose a film folder in Settings > Media folders. Film downloads are not imported until there is one.',
  offers: [],
  releases: [],
  resolved: false,
  createdAt: '2026-12-20T10:07:00.000Z',
  updatedAt: '2026-12-20T10:07:00.000Z',
};
