import type {
  LanguageMatch,
  LanguageVerdict,
  PickedBy,
  RejectionCode,
  ReleaseId,
  Search,
  SearchRelease,
  ShortlistRejected,
} from '@arrhub/contracts';
import { api } from '@/api';
import { encodingOf } from '@/features/music/format';

/** One release as the screen shows it, shortlisted or rejected. */
export interface ReleaseRow {
  id: ReleaseId;
  name: string;
  indexerName: string;
  quality?: string | undefined;
  sizeBytes: number;
  maxSizeBytes?: number | undefined;
  seeders?: number | undefined;
  group?: string | undefined;
  publishDate?: string | undefined;
  /** Only for the shortlist. */
  score?: number | undefined;
  reasons: string[];
  meetsRequirements: boolean;
  rejection?: ShortlistRejected | undefined;
  /** What V2 itself would grab. Grabbing anything else is feedback. */
  isTop: boolean;
  /** Why V2 picked it. Filled by the AI pick from phase 2, and by the rules before that. */
  pickReason?: string | undefined;
  pickedBy?: PickedBy | undefined;
  /** The language engine's verdict, once it judged the release. */
  verdict?: LanguageVerdict | undefined;
  /** How the verdict meets the title's preference, when the server says. */
  languageMatch?: LanguageMatch | undefined;
  /** Music only: the format and bitrate, such as "FLAC · 24-bit/96 kHz", and whether lossless. */
  encoding?: string | undefined;
  lossless?: boolean | undefined;
}

/** A magnet link for a release. The server may have to ask the indexer for it. */
export const magnetOf = async (releaseId: ReleaseId): Promise<string> =>
  (await api.search.magnet({ params: { releaseId } })).magnetUri;

export interface RejectedGroup {
  code: RejectionCode;
  label: string;
  rows: ReleaseRow[];
}

const rejectionLabels: Record<RejectionCode, string> = {
  wrong_title: 'Wrong title',
  quality: 'Quality not wanted',
  too_big: 'Too big',
  too_small: 'Too small',
  seeders: 'Too few seeders',
  blocklisted: 'Blocklisted',
  language: 'Wrong language',
};

/** The release V2 would grab: its pick, or else the best shortlisted one that meets every need. */
export const topReleaseId = (search: Search): ReleaseId | undefined =>
  search.pick?.releaseId ??
  (search.entries.find((entry) => entry.meetsRequirements) ?? search.entries[0])?.releaseId;

const baseRow = (search: Search, release: SearchRelease, top: ReleaseId | undefined) => {
  const indexer = search.indexers.find((one) => one.indexerId === release.indexerId);
  return {
    id: release.id,
    name: release.releaseName,
    indexerName: indexer?.name ?? 'Unknown indexer',
    quality: release.parsed.quality,
    sizeBytes: release.sizeBytes,
    maxSizeBytes: release.maxSizeBytes,
    seeders: release.seeders,
    group: release.parsed.releaseGroup,
    publishDate: release.publishDate,
    isTop: release.id === top,
    pickReason: search.pick?.releaseId === release.id ? search.pick.reason : undefined,
    pickedBy: search.pick?.releaseId === release.id ? search.pick.pickedBy : undefined,
    verdict: release.verdict,
    languageMatch: release.languageMatch,
    encoding: encodingOf(release.parsed.music),
    lossless: release.parsed.music?.lossless,
  };
};

/** The shortlist in its order, with each release's details. */
export const shortlistRows = (search: Search): ReleaseRow[] => {
  const top = topReleaseId(search);
  return search.entries.flatMap((entry) => {
    const release = search.releases.find((one) => one.id === entry.releaseId);
    if (!release) return [];
    return {
      ...baseRow(search, release, top),
      quality: entry.qualityName ?? release.parsed.quality,
      sizeBytes: entry.sizeBytes ?? release.sizeBytes,
      seeders: entry.seeders ?? release.seeders,
      score: entry.score,
      reasons: entry.reasons,
      verdict: release.verdict ?? entry.verdict,
      meetsRequirements: entry.meetsRequirements,
    };
  });
};

/** Rejected releases, grouped by the filter that rejected them, in a fixed order. */
export const rejectedGroups = (search: Search): RejectedGroup[] => {
  const groups = new Map<RejectionCode, ReleaseRow[]>();
  for (const rejection of search.rejected) {
    const release = search.releases.find((one) => one.id === rejection.releaseId);
    if (!release) continue;
    const rows = groups.get(rejection.code) ?? [];
    rows.push({
      ...baseRow(search, release, undefined),
      reasons: [],
      meetsRequirements: false,
      rejection,
    });
    groups.set(rejection.code, rows);
  }
  return (Object.keys(rejectionLabels) as RejectionCode[]).flatMap((code) => {
    const rows = groups.get(code);
    return rows ? { code, label: rejectionLabels[code], rows } : [];
  });
};

const sizeFormat = new Intl.NumberFormat('en', { maximumFractionDigits: 1 });

/** Decimal units, as the indexers and the quality limits use. */
export const formatSize = (bytes: number): string => {
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let value = bytes;
  let unit = 0;
  while (value >= 1000 && unit < units.length - 1) {
    value /= 1000;
    unit += 1;
  }
  return `${sizeFormat.format(value)} ${units[unit] ?? 'B'}`;
};

export const isOverLimit = (row: Pick<ReleaseRow, 'sizeBytes' | 'maxSizeBytes'>): boolean =>
  row.maxSizeBytes !== undefined && row.sizeBytes > row.maxSizeBytes;

/** How old a release is, in its largest whole unit, such as `3 h` or `2 d`. */
export const formatAge = (publishDate: string | undefined, now = Date.now()): string => {
  if (publishDate === undefined) return '—';
  const minutes = Math.max(0, Math.floor((now - Date.parse(publishDate)) / 60_000));
  if (minutes < 60) return `${String(minutes)} min`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${String(hours)} h`;
  const days = Math.floor(hours / 24);
  if (days < 60) return `${String(days)} d`;
  const months = Math.floor(days / 30.44);
  if (months < 24) return `${String(months)} mo`;
  return `${String(Math.floor(days / 365.25))} y`;
};
