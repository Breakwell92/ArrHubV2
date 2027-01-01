import {
  type AiConfig,
  AiConfigSchema,
  attentionActions,
  type CalendarEntry,
  MemberSchema,
  type DiscoverSection,
  type DeletedLibraryFiles,
  DownloadClientConfigSchema,
  type ExternalIds,
  type Copy,
  type CopyHeight,
  CopySchema,
  CopySettingsSchema,
  type MediaInfo,
  type FileSubtitles,
  LanguageCodeSchema,
  IndexerEntrySchema,
  type IndexerHealthEntry,
  LanguageSettingsSchema,
  type LibraryTitleDetail,
  librarySectionOf,
  LibraryTitleDetailSchema,
  type MediaFile,
  type MediaType,
  mergePatch,
  type MetadataResult,
  problemTypes,
  QualityProfileSchema,
  type Route,
  type RouteInput,
  type RouteOutput,
  type Session,
  type Routes,
  SearchSchema,
  SettingsSchema,
  type TitleStatus,
  type UpdateAiEndpointSchema,
} from '@arrhub/contracts';
import { HttpResponse } from 'msw';
import type { z } from 'zod';
import { mockArrPreview, mockArrResult } from './arr-import.js';
import { createMockBackups } from './backup.js';
import { createMockChat } from './chat.js';
import { createMockFeedback } from './feedback.js';
import { createMockLibraryImport } from './library-import.js';
import { createMockPeople } from './people.js';
import { createMockMusic } from './music.js';
import { createMockPlex } from './plex.js';
import { createMockUpdate } from './update.js';
import { createMockPush } from './push.js';
import { createMockRequests } from './requests.js';
import { createMockGames } from './games.js';
import { fail, ProblemError } from './problem.js';
import type { MockState } from './seed.js';
import type { Simulation } from './simulation.js';

type Handler<R extends Route> = (
  input: RouteInput<R>,
  request: Request,
) => RouteOutput<R> | Response;

/** A handler for every route, so a route without one is a type error. */
type Handlers = {
  [Group in keyof Routes]: {
    [Name in keyof Routes[Group]]: Routes[Group][Name] extends Route
      ? Handler<Routes[Group][Name]>
      : never;
  };
};

const find = <T extends { id: string }>(items: readonly T[], id: string): T =>
  items.find((item) => item.id === id) ?? fail(404, 'Not found');

const remove = (items: { id: string }[], id: string) => {
  items.splice(items.indexOf(find(items, id)), 1);
};

const replace = <T>(items: T[], old: T, updated: T): T => {
  items[items.indexOf(old)] = updated;
  return updated;
};

/** Sorts and cuts a list as the query asks. Items without the sort field come last. */
const pageOf = <T extends object>(
  items: readonly T[],
  { page, pageSize, sort }: { page: number; pageSize: number; sort: string },
) => {
  const direction = sort.startsWith('-') ? -1 : 1;
  const field = sort.replace(/^-/, '') as keyof T;
  const sorted = [...items].sort((left, right) => {
    const a = left[field] as string | number | undefined;
    const b = right[field] as string | number | undefined;
    if (a === b) return 0;
    if (a === undefined) return 1;
    if (b === undefined) return -1;
    return (a < b ? -1 : 1) * direction;
  });
  return { items: sorted.slice((page - 1) * pageSize, page * pageSize), total: items.length };
};

const matches = <T>(wanted: readonly T[] | undefined, value: T) =>
  wanted === undefined || wanted.includes(value);

const today = () => new Date().toISOString().slice(0, 10);

/** As the server's games module has it. A platform's file is known by its stored status. */
const gameStatusOf = (title: LibraryTitleDetail): TitleStatus => {
  const platforms = title.platforms ?? [];
  if (platforms.length === 0) {
    return title.files.length > 0 ? 'downloaded' : title.monitored ? 'wanted' : 'missing';
  }
  const missing = platforms.filter(({ monitored, status }) => monitored && status !== 'downloaded');
  const any = platforms.some(({ status }) => status === 'downloaded') || title.files.length > 0;
  if (missing.length === 0 && any) return 'downloaded';
  if (title.monitored && missing.length > 0) return 'wanted';
  return any ? 'downloaded' : 'missing';
};

const statusOf = (title: LibraryTitleDetail): TitleStatus => {
  if (title.mediaType === 'game') return gameStatusOf(title);
  const held = new Set(title.files.flatMap((file) => file.episodeIds));
  const absent =
    title.mediaType === 'film'
      ? title.files.length === 0
        ? [title]
        : []
      : title.episodes.filter(
          ({ id, airDate }) => !held.has(id) && airDate !== undefined && airDate <= today(),
        );
  if (absent.length === 0) return 'downloaded';
  return title.monitored && absent.some((entry) => entry.monitored) ? 'wanted' : 'missing';
};

const sameTitle = (
  left: { mediaType: MediaType; externalIds: ExternalIds },
  right: { mediaType: MediaType; externalIds: ExternalIds },
) =>
  left.mediaType === right.mediaType &&
  Object.entries(left.externalIds).some(
    ([source, value]) => right.externalIds[source as keyof ExternalIds] === value,
  );

const poster = (label: string) => {
  const hue = Array.from(label).reduce((sum, letter) => sum + letter.charCodeAt(0) * 7, 0) % 360;
  const words = label.replace(/[<>&]/g, '').split(' ');
  const lines = words.map((word, index) => {
    const y = 150 + (index - words.length / 2) * 28;
    return `<text x="100" y="${String(y)}">${word}</text>`;
  });
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 300"><rect width="200" height="300" fill="hsl(${String(hue)} 45% 30%)"/><g fill="white" font-family="sans-serif" font-size="22" text-anchor="middle">${lines.join('')}</g></svg>`;
};

// Not a real video. The player ticket (DEV-343) brings its own sample.
const fileBytes = new Uint8Array(64 * 1024).map((_, index) => index % 251);

const sendFile = (request: Request, headers: Record<string, string>) => {
  const size = fileBytes.length;
  const common = { 'Content-Type': 'video/x-matroska', 'Accept-Ranges': 'bytes', ...headers };
  const range = /^bytes=(\d+)-(\d*)$/.exec(request.headers.get('range') ?? '');
  if (!range) return new HttpResponse(fileBytes, { headers: common });
  const start = Number(range[1]);
  const end = Math.min(range[2] ? Number(range[2]) : size - 1, size - 1);
  if (start > end) fail(416, 'Range not satisfiable');
  return new HttpResponse(fileBytes.slice(start, end + 1), {
    status: 206,
    headers: {
      ...common,
      'Content-Range': `bytes ${String(start)}-${String(end)}/${String(size)}`,
    },
  });
};

const signature = 'mock-signature';

const checkSignature = (given: string) => {
  if (given !== signature) fail(401, 'The link has expired');
};

const linksTo = ({ id, episodeIds, sizeBytes, path }: MediaFile) => ({
  id,
  episodeIds,
  sizeBytes,
  fileName: path.split('/').pop() ?? path,
  streamUrl: `/api/files/${id}/stream?signature=${signature}`,
  downloadUrl: `/api/files/${id}/download?signature=${signature}`,
  expiresAt: new Date(Date.now() + 4 * 3_600_000).toISOString(),
});

/** A well-formed link to nothing. */
const mockMagnet = (id: string, name: string) =>
  `magnet:?xt=urn:btih:${id.replace(/-/g, '').padEnd(40, '0')}&dn=${encodeURIComponent(name)}`;

/** Whether a secret is stored after a PATCH: left out keeps it, null clears it. */
const hasSecret = (had: boolean, change: string | null | undefined) =>
  change === undefined ? had : change !== null;

type MockAiEndpoint = NonNullable<AiConfig['local']>;
type MockAiEndpointDraft = { [K in keyof MockAiEndpoint]?: MockAiEndpoint[K] | undefined };
type MockAiEndpointChanges = z.infer<typeof UpdateAiEndpointSchema>;

/**
 * An AI endpoint after a PATCH, as the server applies it: Anthropic's address and model fill in
 * what is left out, and a changed address drops the stored key unless a new one comes with it.
 */
const mockEndpoint = (
  stored: MockAiEndpoint | undefined,
  changes: MockAiEndpointChanges | null | undefined,
): MockAiEndpointDraft | null | undefined => {
  if (!changes) return changes;
  const { apiKey, ...rest } = changes;
  const next: MockAiEndpointDraft = { ...stored, ...rest };
  next.protocol ??= 'openai';
  if (next.protocol === 'anthropic') {
    next.baseUrl ??= 'https://api.anthropic.com';
    next.model ??= 'claude-sonnet-5-5';
  }
  const sameOrigin =
    stored !== undefined &&
    next.baseUrl !== undefined &&
    URL.canParse(next.baseUrl) &&
    new URL(stored.baseUrl).origin === new URL(next.baseUrl).origin;
  const had = sameOrigin && stored.hasApiKey;
  return { ...next, hasApiKey: hasSecret(had, apiKey) };
};

export interface MockRouteOptions {
  /** Off, the mock acts as a server with no TMDB key: no films or series in Discover. */
  tmdb?: boolean;
}

export const createRouteHandlers = (
  state: MockState,
  simulation: Simulation,
  options: MockRouteOptions = {},
): Handlers => {
  const tmdb = options.tmdb ?? true;
  const libraryScanStatus = () => ({
    running: false,
    waitingTitles: 0,
    lastFinishedAt: new Date(Date.now() - 3_600_000).toISOString(),
  });
  let mcpTokens = 0;
  const chat = createMockChat(state);
  const detail = (titleId: string): LibraryTitleDetail => {
    const title = find(state.titles, titleId);
    return { ...title, status: statusOf(title) };
  };

  /** What the metadata providers know: the catalogue, and everything in the library. */
  const metadata = (): MetadataResult[] => {
    const owned = state.titles.map((title) => {
      const { mediaType, format, externalIds, year, overview, posterUrl } = title;
      const library = { titleId: title.id, status: statusOf(title) };
      return {
        mediaType,
        format,
        externalIds,
        title: title.title,
        year,
        overview,
        posterUrl,
        library,
      };
    });
    const others = state.catalogue.filter(
      (result) => !owned.some((title) => sameTitle(result, title)),
    );
    return [...others, ...owned];
  };
  const people = createMockPeople(metadata, () => tmdb);

  // Candidate handles stand for films and series by id. The mock's never expire.
  const candidates = new Map<string, MetadataResult>();
  const handleOf = (result: MetadataResult) => {
    // btoa, as the mock also runs in the browser. The ids are plain ASCII.
    const key = btoa(`${result.mediaType}:${JSON.stringify(result.externalIds)}`);
    const handle = `cand_mock${key.replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_')}`;
    candidates.set(handle, result);
    return handle;
  };
  const stateOf = (result: MetadataResult) =>
    result.library === undefined
      ? { state: 'new' as const }
      : {
          state: result.library.status === 'downloaded' ? ('owned' as const) : ('wanted' as const),
          titleId: result.library.titleId,
        };

  const findFile = (fileId: string) =>
    find(
      state.titles.flatMap((title) => title.files),
      fileId,
    );

  /** Each indexer's health with made-up stats. A failing one is backed off for 15 minutes. */
  const mockIndexerHealth = (): IndexerHealthEntry[] =>
    state.indexers.map(({ id, name, enabled, health }) => {
      const failing = health.status === 'failing';
      const attempts = health.status === 'unknown' ? 0 : 20;
      return {
        indexerId: id,
        ...health,
        name,
        enabled,
        attempts,
        ...(attempts > 0 && { successRate: failing ? 0.4 : 0.95 }),
        ...(health.responseMs !== undefined && { averageResponseMs: health.responseMs + 80 }),
        ...(failing &&
          health.lastFailureAt !== undefined && {
            backedOffUntil: new Date(Date.parse(health.lastFailureAt) + 15 * 60_000).toISOString(),
          }),
      };
    });

  /** The warning threshold from the settings: 20 GB unless set, and 0 for none. */
  const diskWarningBytes = () => Math.round((state.settings.diskSpaceWarningGb ?? 20) * 1024 ** 3);

  const infoOf = ({ verdict, quality = '' }: MediaFile): MediaInfo => {
    const uhd = quality.includes('2160p');
    const audio = verdict?.audioLanguages ?? [undefined];
    return {
      container: 'matroska',
      durationSeconds: 1440,
      video: uhd
        ? { codec: 'hevc', width: 3840, height: 2160 }
        : { codec: 'h264', width: 1920, height: 1080 },
      audio: audio.map((language, index) => ({
        index: index + 1,
        codec: uhd ? 'truehd' : 'aac',
        ...(language && { language }),
        channels: uhd ? 8 : 2,
      })),
      subtitles: (verdict?.subtitleLanguages ?? []).map((language, index) => ({
        index: audio.length + index + 1,
        codec: 'ass',
        language,
      })),
      ...(uhd && { notPlayableReason: 'TrueHD audio' }),
    };
  };

  // As the server guesses: a typical bitrate for the size, and 160 kbit/s of audio.
  const estimate = (height: CopyHeight) =>
    Math.round(((1440 * ((height === 720 ? 2_500_000 : 5_000_000) + 160_000)) / 8) * 1.02);

  const findCopy = (fileId: string, copyId: string) => {
    const copy = find(state.copies, copyId);
    return copy.fileId === fileId ? copy : fail(404, 'No such copy');
  };

  // A ready copy gets a fresh link each time it is asked for, as from the server.
  const withLink = (copy: Copy): Copy =>
    copy.status === 'ready'
      ? {
          ...copy,
          downloadUrl: `/api/files/${copy.fileId}/copies/${copy.id}/download?signature=${signature}`,
          downloadExpiresAt: new Date(Date.now() + 4 * 3_600_000).toISOString(),
        }
      : copy;

  const englishCode = LanguageCodeSchema.parse('en');
  // Subtitles saved by the mock's "Find subtitles", by file.
  const savedSubtitles = new Map<string, string>();
  const subtitlesOf = (file: MediaFile): FileSubtitles => {
    const audio = file.verdict?.audioLanguages ?? [];
    const inside = file.verdict?.subtitleLanguages.some((code) => code === 'en') ?? false;
    const saved = savedSubtitles.get(file.id);
    const english = inside ? 'inside' : saved ? 'beside' : file.verdict ? 'none' : 'unknown';
    return {
      fileId: file.id,
      english,
      needed: english === 'none' && audio.length > 0 && !audio.some((code) => code === 'en'),
      sidecars: saved
        ? [
            {
              fileName: saved,
              language: englishCode,
              forced: false,
              hearingImpaired: false,
              playable: true,
            },
          ]
        : [],
      ...(saved && {
        search: { status: 'saved' as const, at: simulation.now(), attempts: 0, fileName: saved },
      }),
    };
  };
  const sidecarName = (file: MediaFile) =>
    `${(file.path.split(/[\\/]/).at(-1) ?? 'Film').replace(/\.[^.]+$/, '')}.en.srt`;

  const session = (): Session => {
    const member = state.members.find(({ id: memberId }) => memberId === state.signedInAs);
    if (!member) return { role: 'admin', canDownload: true };
    return {
      member,
      role: member.role,
      canDownload: member.role === 'admin' || member.canDownload,
    };
  };
  const invited = (secret: string) =>
    state.members.find(({ id: memberId }) => memberId === state.invites.get(secret)) ??
    fail(404, 'This invite has expired or was already used', problemTypes.inviteInvalid);
  const checkMemberName = (name: string, except?: string) => {
    const taken = state.members.some(
      (member) => member.id !== except && member.name.toLowerCase() === name.toLowerCase(),
    );
    if (taken) fail(409, `There is already someone called ${name}`, problemTypes.nameTaken);
  };

  const addTitle = ({ body }: RouteInput<Routes['library']['add']>) => {
    const { library, ...result } =
      metadata().find((entry) => sameTitle(body, entry)) ?? fail(404, 'No such title');
    if (library) {
      fail(409, `${result.title} is already in the library`, problemTypes.alreadyInLibrary);
    }
    const { mediaFolders, defaultQualityProfiles } = state.settings;
    // Like the server, a game needs its platforms, as the mock can't tell which it is on.
    if (body.mediaType === 'game' && body.platforms === undefined) {
      fail(400, 'Choose the platforms to want this game on', problemTypes.validationFailed);
    }
    const now = simulation.now();
    const title = LibraryTitleDetailSchema.parse({
      ...result,
      id: simulation.newId('title'),
      alternativeTitles: [],
      monitored: body.monitored ?? true,
      waitForMatch: false,
      rootFolder:
        body.rootFolder ?? mediaFolders.find((folder) => folder.mediaType === body.mediaType)?.path,
      qualityProfileId: body.qualityProfileId ?? defaultQualityProfiles[body.mediaType],
      folder: body.folder,
      languagePreference: body.languagePreference,
      status: 'missing',
      ...(body.platforms && {
        platforms: body.platforms.map((platform) => ({
          platform,
          monitored: true,
          status: 'wanted',
        })),
      }),
      seasons: [],
      episodes: [],
      files: [],
      createdAt: now,
      updatedAt: now,
    });
    state.titles.push(title);
    // Like the server: the title is added, but there is nowhere to import it yet.
    return title.rootFolder === undefined
      ? { ...detail(title.id), warning: 'no_media_folder' as const }
      : detail(title.id);
  };
  const requests = createMockRequests(
    state,
    simulation,
    (params) => people.details(params).item,
    ({ mediaType, externalIds }) =>
      addTitle({
        body: { mediaType, externalIds, searchNow: true },
        params: undefined,
        query: undefined,
      }),
  );

  return {
    session: {
      get: () => session(),
      signIn: ({ body }) => {
        const member = state.members.find(({ name }) => name === body.name);
        if (!member || body.password !== 'mock-password') {
          return fail(401, 'The name or password is not right');
        }
        state.signedInAs = member.id;
        return session();
      },
      signOut: () => {
        state.signedInAs = undefined;
        return undefined;
      },
      readInvite: ({ body }) => ({
        name: invited(body.secret).name,
        expiresAt: new Date(Date.now() + 10 * 60_000).toISOString(),
      }),
      acceptInvite: ({ body }) => {
        const member = invited(body.secret);
        member.joined = true;
        state.invites.delete(body.secret);
        state.signedInAs = member.id;
        return session();
      },
    },
    members: {
      list: () => ({ items: state.members }),
      create: ({ body }) => {
        checkMemberName(body.name);
        const member = MemberSchema.parse({
          ...body,
          id: simulation.newId('member'),
          joined: false,
          createdAt: simulation.now(),
        });
        state.members.push(member);
        return member;
      },
      update: ({ params, body }) => {
        const member = find(state.members, params.memberId);
        if (body.name !== undefined) checkMemberName(body.name, member.id);
        return Object.assign(member, body);
      },
      remove: ({ params }) => {
        const { id: memberId } = find(state.members, params.memberId);
        state.members = state.members.filter((member) => member.id !== memberId);
        state.devices = state.devices.filter((device) => device.memberId !== memberId);
        return undefined;
      },
      invite: ({ params, body }) => {
        const { id: memberId } = find(state.members, params.memberId);
        const secret = `mock-invite-${memberId}`;
        state.invites.set(secret, memberId);
        const { family, tailscale, lan } = state.settings.addresses;
        const address = family ?? tailscale ?? lan;
        const minutes = body.lifetime === '1_day' ? 24 * 60 : 10;
        return {
          secret,
          ...(address !== undefined && { address }),
          expiresAt: new Date(Date.now() + minutes * 60_000).toISOString(),
        };
      },
    },
    devices: {
      list: ({ query }) => pageOf(state.devices, query),
      revoke: ({ params }) => {
        find(state.devices, params.deviceId).revoked = true;
        return undefined;
      },
    },
    library: {
      list: ({ query }) => {
        const search = query.search?.toLowerCase() ?? '';
        const titles = state.titles
          .map(({ seasons, episodes, files, platforms, ...title }) => ({
            ...title,
            status: statusOf({
              ...title,
              seasons,
              episodes,
              files,
              ...(platforms && { platforms }),
            }),
            downloading: state.queue.some(
              (item) => item.titleId === title.id && item.status !== 'imported',
            ),
          }))
          .filter(
            (title) =>
              matches(query.mediaType, title.mediaType) &&
              (query.section === undefined || query.section === librarySectionOf(title)) &&
              matches(query.status, title.status) &&
              (query.monitored === undefined || query.monitored === title.monitored) &&
              (query.downloading === undefined || query.downloading === title.downloading) &&
              title.title.toLowerCase().includes(search),
          );
        return pageOf(titles, query);
      },
      get: ({ params }) => detail(params.titleId),
      add: addTitle,
      update: ({ params, body }) => {
        const title = find(state.titles, params.titleId);
        const merged = mergePatch(title, { ...body, updatedAt: simulation.now() });
        replace(state.titles, title, LibraryTitleDetailSchema.parse(merged));
        return detail(params.titleId);
      },
      remove: ({ params }) => {
        remove(state.titles, params.titleId);
        return undefined;
      },
      setSeasonMonitored: ({ params, body }) => {
        const title = find(state.titles, params.titleId);
        const season = find(title.seasons, params.seasonId);
        season.monitored = body.monitored;
        for (const episode of title.episodes) {
          if (episode.seasonId === season.id) episode.monitored = body.monitored;
        }
        return detail(title.id);
      },
      setEpisodeMonitored: ({ params, body }) => {
        const title = find(state.titles, params.titleId);
        find(title.episodes, params.episodeId).monitored = body.monitored;
        return detail(title.id);
      },
    },
    calendar: {
      list: ({ query }) => {
        const entries = state.titles.flatMap((title): CalendarEntry[] => {
          const entry = (date: string | undefined, downloaded: boolean) =>
            date === undefined || date < query.from || date > query.to
              ? []
              : [
                  {
                    titleId: title.id,
                    titleName: title.title,
                    mediaType: title.mediaType,
                    date,
                    status: downloaded
                      ? ('downloaded' as const)
                      : date > today()
                        ? ('upcoming' as const)
                        : ('missing' as const),
                  },
                ];
          if (title.mediaType === 'film') return entry(title.releaseDate, title.files.length > 0);
          return title.episodes.flatMap((episode) => {
            const { id, seasonNumber, episodeNumber } = episode;
            const held = title.files.some((file) => file.episodeIds.includes(id));
            return entry(episode.airDate, held).map((shared) => ({
              ...shared,
              episode: { id, seasonNumber, episodeNumber, title: episode.title },
            }));
          });
        });
        return pageOf(
          entries.filter((entry) => matches(query.mediaType, entry.mediaType)),
          query,
        );
      },
    },
    metadata: {
      search: ({ query }) => ({
        results: metadata().filter(
          (result) =>
            (query.mediaType === undefined || query.mediaType === result.mediaType) &&
            result.title.toLowerCase().includes(query.query.toLowerCase()),
        ),
      }),
      discover: () => {
        // Without TMDB, only anime.
        // Discover is for films, series and anime.
        const all = metadata().filter(
          (result) =>
            (tmdb && (result.mediaType === 'film' || result.mediaType === 'series')) ||
            result.mediaType === 'anime',
        );
        const rows: DiscoverSection[] = [
          { kind: 'trending', items: all.slice(0, 8) },
          { kind: 'popular', items: all.slice(3, 12) },
          { kind: 'upcoming', items: all.filter((result) => (result.year ?? 0) >= 2025) },
        ];
        const because = state.titles.find((title) => title.mediaType === 'anime');
        if (because) {
          rows.push({
            kind: 'because_you_have',
            titleId: because.id,
            titleName: because.title,
            items: all.filter((result) => result.mediaType === 'anime' && !result.library),
          });
        }
        // Made up: the seed has no genres, so each row starts further along the catalogue.
        ['Action', 'Action & Adventure', 'Comedy', 'Drama', 'Fantasy', 'Sci-Fi'].forEach(
          (genre, index) => {
            const items = [...all.slice(index), ...all.slice(0, index)].slice(0, 10);
            rows.push({ kind: 'genre', genre, items });
          },
        );
        const unavailable = tmdb
          ? []
          : (['film', 'series'] as const).map((mediaType) => ({
              mediaType,
              reason: 'tmdb_key_missing' as const,
            }));
        return { rows: rows.filter((row) => row.items.length > 0), unavailable };
      },
      details: ({ params }) => people.details(params),
      person: ({ params }) => people.person(params),
      image: ({ params }) => {
        const title =
          people.photoName(params.imageId) ??
          [...state.titles, ...state.catalogue].find(
            (entry) => entry.posterUrl === `/api/images/${params.imageId}`,
          )?.title ??
          fail(404, 'Not found');
        return new HttpResponse(poster(title), { headers: { 'Content-Type': 'image/svg+xml' } });
      },
    },
    requests,
    discovery: {
      findCandidates: ({ body }) => ({
        candidates: metadata()
          .filter(
            (result) =>
              result.mediaType === body.mediaType &&
              result.title.toLowerCase().includes(body.query.toLowerCase()),
          )
          .slice(0, body.limit)
          .map((result) => ({
            handle: handleOf(result),
            mediaType: body.mediaType,
            ...stateOf(result),
          })),
      }),
      candidate: ({ params }) => {
        const result = candidates.get(params.handle) ?? fail(404, 'No such candidate');
        return {
          handle: params.handle,
          mediaType: result.mediaType === 'series' ? 'series' : 'film',
          ...stateOf(result),
          title: result.title,
          ...(result.year !== undefined && { year: result.year }),
          ...(result.posterUrl !== undefined && { posterUrl: result.posterUrl }),
          externalIds: result.externalIds,
          expiresAt: new Date(Date.now() + 60 * 60_000).toISOString(),
        };
      },
      anime: ({ query }) => ({
        items: metadata()
          .filter(
            (result) =>
              result.mediaType === 'anime' &&
              result.externalIds.anilist !== undefined &&
              (query.search === undefined ||
                result.title.toLowerCase().includes(query.search.toLowerCase())),
          )
          .slice(0, query.limit)
          .map((result) => ({
            anilistId: result.externalIds.anilist ?? '',
            name: result.title,
            ...(result.year !== undefined && { year: result.year }),
            genres: [],
            ...stateOf(result),
          })),
      }),
    },
    search: {
      start: ({ body: { platform, ...body } }) => {
        find(state.titles, body.titleId);
        const search = SearchSchema.parse({
          ...body,
          id: simulation.newId('search'),
          status: 'running',
          indexers: state.indexers
            .filter((indexer) => indexer.enabled)
            .map(({ id, name }) => ({ indexerId: id, name, status: 'searching' })),
          entries: [],
          rejected: [],
          releases: [],
          createdAt: simulation.now(),
        });
        state.searches.push(search);
        // A search for a game asks for one platform. The search itself doesn't say which.
        if (platform !== undefined) state.searchPlatforms.set(search.id, platform);
        return search;
      },
      get: ({ params }) => find(state.searches, params.searchId),
      automatic: ({ body }) => {
        find(state.titles, body.titleId);
        return undefined;
      },
      grab: ({ body }) => {
        const search = find(state.searches, body.searchId);
        const release = find(search.releases, body.releaseId);
        const pick =
          search.pick?.releaseId === release.id
            ? search.pick
            : { pickedBy: 'user' as const, reason: "You chose it over V2's pick" };
        return simulation.grab(find(state.titles, search.titleId), release, pick);
      },
      magnet: ({ params }) => {
        const { id, releaseName } = find(
          [...state.searches, ...state.attention].flatMap(({ releases }) => releases),
          params.releaseId,
        );
        return { magnetUri: mockMagnet(id, releaseName) };
      },
    },
    queue: {
      list: ({ query }) =>
        pageOf(
          state.queue.filter((item) => matches(query.status, item.status)),
          query,
        ),
      remove: ({ params, query }) => {
        // Accepting a finished torrent's cleanup suggestion. The mock lists no imported downloads.
        const suggested = state.cleanup.findIndex(
          (one) => one.kind === 'seeded_torrent' && one.downloadItemId === params.downloadItemId,
        );
        if (suggested >= 0) {
          state.cleanup.splice(suggested, 1);
          if (!state.queue.some((one) => one.id === params.downloadItemId)) return undefined;
        }
        const item = find(state.queue, params.downloadItemId);
        remove(state.queue, item.id);
        if (query.blocklist) simulation.blocklist(item);
        simulation.emit({ type: 'queue_progress', items: [], removed: [item.id] });
        return undefined;
      },
      retryImport: ({ params }) => {
        const item = find(state.queue, params.downloadItemId);
        if (item.importResult?.status !== 'failed') {
          fail(409, 'Only a failed import can be tried again');
        }
        simulation.importAgain(item);
        return structuredClone(item);
      },
    },
    history: {
      list: ({ query }) =>
        pageOf(
          state.history.filter(
            (event) =>
              matches(query.type, event.type) &&
              (query.titleId === undefined || query.titleId === event.titleId),
          ),
          query,
        ),
    },
    blocklist: {
      list: ({ query }) =>
        pageOf(
          state.blocklist.filter(
            (entry) =>
              matches(query.reason, entry.reason) &&
              (query.titleId === undefined || query.titleId === entry.titleId),
          ),
          query,
        ),
      remove: ({ params }) => {
        remove(state.blocklist, params.blocklistEntryId);
        return undefined;
      },
    },
    attention: {
      list: ({ query }) =>
        pageOf(
          state.attention.filter(
            (item) =>
              matches(query.kind, item.kind) &&
              (query.resolved === undefined || query.resolved === item.resolved),
          ),
          query,
        ),
      act: ({ params, body }) => {
        const item = find(state.attention, params.attentionItemId);
        if (item.resolved) fail(409, 'Already resolved', problemTypes.alreadyResolved);
        if (!attentionActions[item.kind].includes(body.action)) {
          fail(400, `This item does not allow ${body.action}`, problemTypes.validationFailed);
        }
        if (body.action === 'grab') {
          const offered =
            item.releaseId === body.releaseId ||
            item.offers.some((offer) => offer.releaseId === body.releaseId);
          if (!offered) fail(404, 'That release is not one this item offers');
          const release = find(item.releases, body.releaseId);
          simulation.grab(find(state.titles, item.titleId ?? ''), release, {
            pickedBy: 'user',
            reason: 'You picked it in Needs attention',
          });
        }
        if (body.action === 'wait_for_match' && item.titleId !== undefined) {
          find(state.titles, item.titleId).waitForMatch = true;
        }
        if (item.kind === 'failed_check' && body.action === 'keep_anyway') {
          // The download it would import has to be there still.
          const download = state.queue.find((one) => one.releaseId === item.releaseId);
          if (!download) {
            fail(409, 'The download is no longer in qBittorrent, so there is nothing to import');
          }
        }
        simulation.resolveAttention(item);
        // The item as it is now, resolved, as the server answers.
        return structuredClone(item);
      },
    },
    indexers: {
      list: ({ query }) => pageOf(state.indexers, query),
      definitions: ({ query }) => pageOf(state.definitions, query),
      create: ({ body: { apiKey, ...body } }) => {
        const now = simulation.now();
        const indexer = IndexerEntrySchema.parse({
          ...body,
          id: simulation.newId('indexer'),
          hasApiKey: apiKey !== undefined,
          createdAt: now,
          updatedAt: now,
          health: { status: 'unknown', consecutiveFailures: 0 },
        });
        state.indexers.push(indexer);
        return indexer;
      },
      update: ({ params, body: { apiKey, ...changes } }) => {
        const indexer = find(state.indexers, params.indexerId);
        const merged = mergePatch(indexer, {
          ...changes,
          hasApiKey: hasSecret(indexer.hasApiKey, apiKey),
          updatedAt: simulation.now(),
        });
        return replace(state.indexers, indexer, IndexerEntrySchema.parse(merged));
      },
      remove: ({ params }) => {
        remove(state.indexers, params.indexerId);
        return undefined;
      },
      testNew: () => ({ ok: true }),
      test: ({ params }) => {
        const { lastError } = find(state.indexers, params.indexerId).health;
        return lastError === undefined ? { ok: true } : { ok: false, message: lastError };
      },
    },
    downloadClient: {
      get: () => state.downloadClient,
      update: ({ body: { password, ...changes } }) => {
        const merged = mergePatch(state.downloadClient, {
          ...changes,
          hasPassword: hasSecret(state.downloadClient.hasPassword, password),
        });
        state.downloadClient = DownloadClientConfigSchema.parse(merged);
        return state.downloadClient;
      },
      test: () => ({ ok: true, message: 'Connected, and bound to wg0' }),
    },
    quality: {
      listQualities: ({ query }) => pageOf(state.qualities, query),
      listProfiles: ({ query }) => pageOf(state.profiles, query),
      createProfile: ({ body }) => {
        const now = simulation.now();
        const profile = QualityProfileSchema.parse({
          ...body,
          id: simulation.newId('profile'),
          createdAt: now,
          updatedAt: now,
        });
        state.profiles.push(profile);
        return profile;
      },
      updateProfile: ({ params, body }) => {
        const profile = find(state.profiles, params.qualityProfileId);
        const merged = mergePatch(profile, { ...body, updatedAt: simulation.now() });
        return replace(state.profiles, profile, QualityProfileSchema.parse(merged));
      },
      removeProfile: ({ params }) => {
        if (state.titles.some((title) => title.qualityProfileId === params.qualityProfileId)) {
          fail(409, 'Titles still use this profile', problemTypes.profileInUse);
        }
        remove(state.profiles, params.qualityProfileId);
        return undefined;
      },
    },
    language: {
      getSettings: () => state.language,
      updateSettings: ({ body }) => {
        state.language = LanguageSettingsSchema.parse(mergePatch(state.language, body));
        return state.language;
      },
      setTitlePreference: ({ params, body }) => {
        const title = find(state.titles, params.titleId);
        title.languagePreference = body.preference ?? undefined;
        return undefined;
      },
      recheckTitle: ({ params }) => {
        const title = find(state.titles, params.titleId);
        for (const { id: fileId, verdict } of title.files) {
          if (!verdict) continue;
          const passed = verdict.audioLanguages.some((language) => language === 'en');
          simulation.emit({ type: 'language_check', titleId: title.id, fileId, passed, verdict });
        }
        return undefined;
      },
      // The mock checks nothing: a title scan is a re-check, and the library was scanned an hour ago.
      scanLibrary: ({ body }) => {
        if (body.titleId !== undefined) find(state.titles, body.titleId);
        return libraryScanStatus();
      },
      // The mock's AI is always back: a pending verdict loses its mark, and the rest stay as they are.
      rejudgeRelease: ({ params }) => {
        const judged = [
          ...state.searches.flatMap((search) => search.releases),
          ...state.attention.filter((item) => item.releaseId !== undefined),
        ].filter(
          (found) => ('releaseId' in found ? found.releaseId : found.id) === params.releaseId,
        );
        const verdict = judged.find((found) => found.verdict)?.verdict ?? fail(404, 'Not judged');
        if (!verdict.aiPending) return verdict;
        const answered = { ...verdict };
        delete answered.aiPending;
        for (const found of judged) if (found.verdict) found.verdict = answered;
        return answered;
      },
      reputation: ({ query }) =>
        pageOf(
          state.reputation.filter((entry) => matches(query.kind, entry.kind)),
          query,
        ),
    },
    ai: {
      getSettings: () => state.ai,
      updateSettings: ({ body }) => {
        const merged = mergePatch(state.ai, {
          ...body,
          local: mockEndpoint(state.ai.local, body.local),
          frontier: mockEndpoint(state.ai.frontier, body.frontier),
        });
        const parsed = AiConfigSchema.safeParse(merged);
        if (!parsed.success) {
          throw new ProblemError({
            type: problemTypes.validationFailed,
            title: 'The request is not valid',
            status: 400,
            errors: parsed.error.issues.map(({ path, message }) => ({
              path: ['body', ...path].join('.'),
              message,
            })),
          });
        }
        state.ai = parsed.data;
        return state.ai;
      },
      // Never calls a model. An address on the reserved .invalid domain can't be reached, and a
      // frontier model refuses to answer without a key.
      test: ({ body }) => {
        const endpoint = mockEndpoint(state.ai[body.endpoint], body.changes ?? {}) ?? {};
        const host = endpoint.baseUrl && new URL(endpoint.baseUrl).hostname;
        if (!host || !endpoint.model) return { ok: false, message: 'Set the address and model' };
        if (host.endsWith('.invalid')) return { ok: false, message: `Could not reach ${host}` };
        if (body.endpoint === 'frontier' && !endpoint.hasApiKey) {
          return { ok: false, message: 'The API key was refused' };
        }
        return { ok: true, message: `${endpoint.model} answered in 0.4 s` };
      },
      getMcp: () => state.mcp,
      updateMcp: ({ body }) => Object.assign(state.mcp, body),
      // A new one each time, as the server's. Only whether there is one is kept.
      rotateMcpToken: () => {
        state.mcp.hasToken = true;
        mcpTokens += 1;
        return { token: `mock-mcp-token-${String(mcpTokens)}` };
      },
    },
    chat,
    files: {
      info: ({ params }) => infoOf(findFile(params.fileId)),
      createLinks: ({ params }) => linksTo(findFile(params.fileId)),
      listMagnets: ({ params }) => {
        const { mediaType, title, files } = find(state.titles, params.titleId);
        // An album came as one torrent, and any other file as one of its own.
        if (mediaType === 'music' && files[0]) {
          const magnetUri = mockMagnet(files[0].id, title);
          return {
            magnets: [{ releaseName: title, magnetUri, fileIds: files.map(({ id }) => id) }],
          };
        }
        return {
          magnets: files.map(({ id, path }) => {
            const releaseName = (path.split('/').pop() ?? path).replace(/\.\w+$/, '');
            return { releaseName, magnetUri: mockMagnet(id, releaseName), fileIds: [id] };
          }),
        };
      },
      createSeasonLinks: ({ params }) => {
        const title =
          state.titles.find((entry) => entry.seasons.some(({ id }) => id === params.seasonId)) ??
          fail(404, 'Not found');
        const files = title.episodes
          .filter((episode) => episode.seasonId === params.seasonId)
          .flatMap(({ id }) => title.files.filter((file) => file.episodeIds.includes(id)));
        return { files: [...new Set(files)].map(linksTo) };
      },
      stream: ({ query, params }, request) => {
        checkSignature(query.signature);
        findFile(params.fileId);
        return sendFile(request, {});
      },
      download: ({ query, params }, request) => {
        checkSignature(query.signature);
        const name = encodeURIComponent(linksTo(findFile(params.fileId)).fileName);
        return sendFile(request, {
          'Content-Disposition': `attachment; filename*=UTF-8''${name}`,
        });
      },
      createAlbumDownload: ({ params }) => {
        const { id, title, year, files } = find(state.titles, params.titleId);
        if (files.length === 0) fail(404, 'Nothing of this album is downloaded');
        return {
          fileName: `${title}${year === undefined ? '' : ` (${String(year)})`}.zip`,
          sizeBytes: files.reduce((total, { sizeBytes }) => total + sizeBytes, 0),
          downloadUrl: `/api/files/albums/${id}/download?signature=${signature}`,
          expiresAt: new Date(Date.now() + 4 * 3_600_000).toISOString(),
        };
      },
      downloadAlbum: ({ query, params }) => {
        checkSignature(query.signature);
        find(state.titles, params.titleId);
        return new HttpResponse(fileBytes, {
          headers: {
            'Content-Type': 'application/zip',
            'Content-Disposition': 'attachment; filename="album.zip"',
          },
        });
      },
      // Each platform has one file, so it is saved as it is.
      createGameDownload: ({ params }) => {
        const file =
          find(state.titles, params.titleId).files.find(({ path }) =>
            path.includes(`/${params.platform}/`),
          ) ?? fail(404, 'Nothing of this game is downloaded for that platform');
        const { fileName, sizeBytes, downloadUrl, expiresAt } = linksTo(file);
        return { fileName, sizeBytes, downloadUrl, expiresAt, fileCount: 1 };
      },
      downloadGame: ({ query, params }) => {
        checkSignature(query.signature);
        find(state.titles, params.titleId);
        return new HttpResponse(fileBytes, {
          headers: {
            'Content-Type': 'application/zip',
            'Content-Disposition': 'attachment; filename="game.zip"',
          },
        });
      },
    },
    subtitles: {
      getTitle: ({ params }) => ({
        enabled: true,
        files: find(state.titles, params.titleId).files.map(subtitlesOf),
      }),
      getFile: ({ params }) => subtitlesOf(findFile(params.fileId)),
      find: ({ params }) => {
        const file = findFile(params.fileId);
        const before = subtitlesOf(file);
        if (before.english === 'inside') {
          return { ...before, search: { status: 'present', at: simulation.now(), attempts: 0 } };
        }
        savedSubtitles.set(file.id, sidecarName(file));
        return subtitlesOf(file);
      },
      read: ({ params }) => {
        findFile(params.fileId);
        return {
          fileName: params.fileName,
          language: englishCode,
          vtt: 'WEBVTT\n\n00:00:01.000 --> 00:00:04.000\nA subtitle from the mock.\n',
        };
      },
    },
    copies: {
      list: ({ params }) => {
        const file = findFile(params.fileId);
        return {
          sizeBytes: file.sizeBytes,
          estimates: ([720, 1080] as const).map((height) => ({
            height,
            estimatedSizeBytes: estimate(height),
          })),
          copies: state.copies.filter((copy) => copy.fileId === file.id).map(withLink),
        };
      },
      // Converts nothing: the simulation moves each copy on a tenth a tick, one at a time.
      start: ({ params, body }) => {
        const file = findFile(params.fileId);
        const info = infoOf(file);
        if (!info.audio.some(({ index }) => index === body.audioTrack)) {
          fail(422, `The file has no audio track ${String(body.audioTrack)}`);
        }
        const subtitle = info.subtitles.find(({ index }) => index === body.subtitleTrack);
        if (body.subtitleTrack !== undefined && !subtitle) {
          fail(422, `The file has no subtitle track ${String(body.subtitleTrack)}`);
        }
        const same = state.copies.find(
          (copy) =>
            copy.fileId === file.id &&
            copy.height === body.height &&
            copy.audioTrack === body.audioTrack &&
            copy.subtitleTrack === body.subtitleTrack &&
            copy.status !== 'failed',
        );
        if (same) return withLink(same);
        const name = linksTo(file).fileName.replace(/\.[^.]{1,5}$/, '');
        const copy = CopySchema.parse({
          id: (state.copies.length + 1).toString(16).padStart(32, '0'),
          fileId: file.id,
          ...body,
          status: 'queued',
          progress: 0,
          subtitles: subtitle ? 'track' : 'none',
          estimatedSizeBytes: estimate(body.height),
          fileName: `${name} (${String(body.height)}p).mp4`,
          createdAt: new Date().toISOString(),
        });
        state.copies.unshift(copy);
        simulation.emit({
          type: 'copy_progress',
          fileId: copy.fileId,
          copyId: copy.id,
          status: copy.status,
          progress: 0,
        });
        return copy;
      },
      get: ({ params }) => withLink(findCopy(params.fileId, params.copyId)),
      cancel: ({ params }) => {
        const copy = findCopy(params.fileId, params.copyId);
        remove(state.copies, copy.id);
        simulation.emit({
          type: 'copy_progress',
          fileId: copy.fileId,
          copyId: copy.id,
          status: 'cancelled',
          progress: copy.progress,
        });
      },
      download: ({ query, params }, request) => {
        checkSignature(query.signature);
        const copy = findCopy(params.fileId, params.copyId);
        if (copy.status !== 'ready') fail(404, 'The copy is not ready');
        return sendFile(request, {
          'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(copy.fileName)}`,
        });
      },
      getSettings: () => state.copySettings,
      updateSettings: ({ body }) => {
        state.copySettings = CopySettingsSchema.parse({ ...state.copySettings, ...body });
        return state.copySettings;
      },
    },
    settings: {
      get: () => state.settings,
      update: ({ body }) => {
        state.settings = SettingsSchema.parse(mergePatch(state.settings, body));
        // Like the server: once film, series and anime each have a folder, nothing is missing.
        const types = new Set(state.settings.mediaFolders.map(({ mediaType }) => mediaType));
        if ((['film', 'series', 'anime'] as const).every((type) => types.has(type))) {
          for (const item of state.attention) {
            if (item.kind === 'media_folder_missing' && !item.resolved) {
              simulation.resolveAttention(item);
            }
          }
        }
        return state.settings;
      },
    },
    system: {
      health: () => ({ status: 'ok' }),
      status: () => ({
        version: '2.0.0-mock',
        startedAt: new Date(Date.now() - 86_400_000).toISOString(),
        downloadClient: { ok: true },
        vpn: { ok: true, message: 'Bound to wg0, which is up' },
        ...(state.settings.addresses.tailscale !== undefined && { tailscale: { ok: true } }),
        ai: { inUse: 'local' },
        disks: state.disks,
        tools: { ffmpeg: { ok: true }, ffprobe: { ok: true } },
        libraryScan: libraryScanStatus(),
      }),
      ...createMockUpdate(),
    },
    health: {
      summary: () => {
        const indexers = mockIndexerHealth().filter(({ enabled }) => enabled);
        const threshold = diskWarningBytes();
        return {
          indexers: {
            total: indexers.length,
            healthy: indexers.filter(({ status }) => status === 'healthy').length,
            failing: indexers.filter(({ status }) => status === 'failing').length,
            backedOff: indexers.filter(({ backedOffUntil }) => backedOffUntil).length,
          },
          disks: state.disks.map((disk) => ({
            ...disk,
            role: disk.path === '/downloads' ? ('downloads' as const) : ('media' as const),
            low: threshold > 0 && disk.freeBytes < threshold,
          })),
          diskWarningBytes: threshold,
        };
      },
      indexers: () => ({ items: mockIndexerHealth() }),
      cleanup: () => ({
        items: structuredClone(state.cleanup),
        reclaimableBytes: state.cleanup.reduce((sum, one) => sum + one.reclaimableBytes, 0),
        warnings: [],
      }),
      removeFile: ({ body }) => {
        const index = state.cleanup.findIndex(
          (one) => one.kind === 'superseded_file' && one.path === body.path,
        );
        const found =
          state.cleanup[index] ??
          fail(404, 'ArrHub does not know that file as one a later import replaced');
        if (body.deletePermanently !== true) {
          fail(
            400,
            'There is no recycle folder, so the file would be deleted for good. Send deletePermanently: true to confirm',
            problemTypes.validationFailed,
          );
        }
        state.cleanup.splice(index, 1);
        return { path: body.path, outcome: 'deleted', freedBytes: found.reclaimableBytes };
      },
      // The mock has no disk, so a file was created when it was added.
      libraryFiles: ({ query }) => {
        const direction = query.sort === 'createdAt' ? 1 : -1;
        const files = state.titles
          .flatMap((title) => title.files.map((file) => ({ title, file })))
          .sort(
            (a, b) =>
              direction * a.file.addedAt.localeCompare(b.file.addedAt) ||
              a.file.path.localeCompare(b.file.path),
          )
          .map(({ title, file }) => ({
            id: file.id,
            titleId: title.id,
            titleName: title.title,
            mediaType: title.mediaType,
            path: file.path,
            createdAt: file.addedAt,
            sizeBytes: file.sizeBytes,
            reclaimableBytes: file.sizeBytes,
          }));
        const { page, pageSize } = query;
        return { items: files.slice((page - 1) * pageSize, page * pageSize), total: files.length };
      },
      deleteLibraryFiles: ({ body }) => {
        const result: DeletedLibraryFiles = { deleted: [], failed: [], freedBytes: 0 };
        for (const id of body.fileIds) {
          const title = state.titles.find(({ files }) => files.some((file) => file.id === id));
          const file = title?.files.find((one) => one.id === id);
          if (!title || !file) {
            result.failed.push({ id, message: 'The file is no longer in the library' });
            continue;
          }
          title.files = title.files.filter((one) => one !== file);
          for (const episode of title.episodes) {
            if (file.episodeIds.includes(episode.id)) episode.monitored = false;
          }
          if (title.mediaType === 'film' && title.files.length === 0) title.monitored = false;
          result.deleted.push(id);
          result.freedBytes += file.sizeBytes;
        }
        return result;
      },
    },
    events: {
      stream: (_, request) =>
        new HttpResponse(simulation.connect(request.headers.get('last-event-id')), {
          headers: { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store' },
        }),
    },
    migrate: {
      arrDryRun: ({ body }) => mockArrPreview(body),
      arrImport: ({ body }) => mockArrResult(mockArrPreview(body)),
    },
    backup: createMockBackups(),
    plex: createMockPlex(),
    feedback: createMockFeedback(),
    push: createMockPush(),
    games: createMockGames({
      detail,
      title: (titleId) => find(state.titles, titleId),
      indexers: () => state.indexers,
    }),
    music: createMockMusic(state, detail),
    libraryImport: createMockLibraryImport(),
  };
};
