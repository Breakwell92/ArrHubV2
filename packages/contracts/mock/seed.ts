import {
  AiConfigSchema,
  AttentionEntrySchema,
  BlocklistEntrySchema,
  type CleanupSuggestion,
  CleanupSuggestionSchema,
  type DiskSpace,
  DeviceSchema,
  DownloadClientConfigSchema,
  HistoryEntrySchema,
  IndexerDefinitionSchema,
  IndexerEntrySchema,
  type LanguageSettings,
  LibraryTitleDetailSchema,
  type McpConfig,
  MetadataResultSchema,
  QualityProfileSchema,
  QualitySchema,
  QueueItemSchema,
  ReputationSchema,
  type Search,
  type Copy,
  SearchReleaseSchema,
  SettingsSchema,
  ShortlistEntrySchema,
  ShortlistRejectedSchema,
} from '@arrhub/contracts';
import { z } from 'zod';

// Ids of things outside ArrHub, such as TMDB's, are only meant to look right.

const kinds = [
  'title',
  'season',
  'episode',
  'release',
  'search',
  'pick',
  'grab',
  'download',
  'import',
  'blocklist',
  'attention',
  'device',
  'profile',
  'indexer',
  'file',
  'history',
] as const;

/** A stable id, so a page can be reloaded: `id('title', 1)` is always the same. */
export const id = (kind: (typeof kinds)[number], number: number): string =>
  `${(kinds.indexOf(kind) + 1).toString(16).padStart(8, '0')}-0000-4000-8000-${String(number).padStart(12, '0')}`;

export const gigabyte = 1_000_000_000;

const verdict = (
  audioLanguages: string[],
  subtitleLanguages: string[],
  confidence: number,
  decidingStage: string,
  reason: string,
  checkedAt: string,
) => ({
  audioLanguages,
  subtitleLanguages,
  confidence,
  decidingStage,
  reasons: [reason],
  signals: [
    {
      stage: decidingStage,
      audioLanguages,
      subtitleLanguages,
      confidence,
      reasons: [reason],
      checkedAt,
    },
  ],
  checkedAt,
});

export const createSeed = (now: Date) => {
  const ago = (hours: number) => new Date(now.getTime() - hours * 3_600_000).toISOString();
  const day = (offset: number) => ago(-24 * offset).slice(0, 10);
  const stamps = (hours: number) => ({ createdAt: ago(hours), updatedAt: ago(hours) });

  const english = (confidence: number, stage = 'downloaded_file_check') =>
    verdict(['en', 'ja'], ['en'], confidence, stage, 'English and Japanese audio', ago(30));
  const japaneseOnly = (confidence: number, stage = 'downloaded_file_check') =>
    verdict(['ja'], ['en'], confidence, stage, 'Japanese audio with English subtitles', ago(30));

  /** A verdict from several stages' signals: `[stage, audio, subtitles, confidence, reason, evidence]`. */
  const judged = (
    decidingStage: string,
    signals: [string, string[], string[], number, string, string][],
    hours = 1,
  ) => {
    const checkedAt = ago(hours);
    const all = signals.map(
      ([stage, audioLanguages, subtitleLanguages, confidence, reason, evidence]) => ({
        stage,
        audioLanguages,
        subtitleLanguages,
        confidence,
        reasons: [reason],
        evidence,
        checkedAt,
      }),
    );
    const deciding = all.find((signal) => signal.stage === decidingStage) ?? all[0];
    if (!deciding) throw new Error('a verdict needs a signal');
    const { audioLanguages, subtitleLanguages, confidence, reasons } = deciding;
    return {
      audioLanguages,
      subtitleLanguages,
      confidence,
      decidingStage,
      reasons,
      signals: all,
      checkedAt,
    };
  };
  // Frieren wants English audio. One verdict for each kind of badge the search screen shows.
  const frierenVerdicts = {
    dual: judged('indexer_metadata', [
      [
        'release_name',
        ['en', 'ja'],
        ['en'],
        0.8,
        'The name says Dual-Audio and Eng-Subs',
        'Dual-Audio, Eng-Subs',
      ],
      [
        'indexer_metadata',
        ['en', 'ja'],
        ['en'],
        0.94,
        'The details page lists English and Japanese audio',
        'Audio: English, Japanese. Subtitles: English',
      ],
    ]),
    dub: judged('release_name', [
      ['release_name', ['en'], [], 0.97, 'The name says English Dub', 'English Dub'],
    ]),
    unsure: judged('ai_judge', [
      [
        'release_name',
        ['en', 'ja'],
        [],
        0.45,
        'The name says Dual-Audio, but FakeSubs has been wrong 9 times in 11',
        'Dual-Audio',
      ],
      [
        'file_list',
        ['ja'],
        ['en'],
        0.55,
        'One video file, with no second audio file or dub folder',
        'Frieren - 06 [1080p].mkv (1.2 GB), Frieren - 06.eng.ass',
      ],
      [
        'ai_judge',
        ['ja'],
        ['en'],
        0.62,
        'The name and the file list disagree. Most likely Japanese audio with English subtitles',
        'Release name, file list and the group record',
      ],
    ]),
    subtitles: judged('indexer_metadata', [
      [
        'release_name',
        ['ja'],
        ['en'],
        0.85,
        'SubsPlease releases are Japanese audio with English subtitles',
        'SubsPlease, English-translated',
      ],
      [
        'indexer_metadata',
        ['ja'],
        ['en'],
        0.93,
        'The details page lists Japanese audio and English subtitles',
        'Audio: Japanese. Subtitles: English',
      ],
    ]),
    remux: judged('release_name', [
      ['release_name', ['en', 'ja'], [], 0.86, 'The name says DUAL', 'DUAL'],
    ]),
    raw: judged('release_name', [
      [
        'release_name',
        ['ja'],
        [],
        0.9,
        'The name says RAW: Japanese audio and no subtitles',
        'RAW',
      ],
    ]),
  };
  /** Each judged release's verdict, and how it meets the title's preference. */
  const judgements = new Map<number, { verdict: object; languageMatch: string }>([
    [1, { verdict: frierenVerdicts.dual, languageMatch: 'match' }],
    [2, { verdict: frierenVerdicts.dub, languageMatch: 'match' }],
    [3, { verdict: frierenVerdicts.unsure, languageMatch: 'no_match' }],
    [4, { verdict: frierenVerdicts.subtitles, languageMatch: 'no_match' }],
    [5, { verdict: frierenVerdicts.remux, languageMatch: 'match' }],
    [10, { verdict: frierenVerdicts.raw, languageMatch: 'no_match' }],
  ]);

  const film = (
    number: number,
    title: string,
    year: number,
    tmdb: string,
    more: object = {},
    file?: object,
  ) => ({
    id: id('title', number),
    mediaType: 'film',
    title,
    year,
    releaseDate: `${String(year)}-03-01`,
    runtimeMinutes: 110,
    originalLanguage: 'en',
    externalIds: { tmdb },
    alternativeTitles: [],
    monitored: true,
    waitForMatch: false,
    rootFolder: '/media/films',
    qualityProfileId: id('profile', 1),
    posterUrl: `/api/images/title-${String(number)}`,
    status: 'missing',
    ...stamps(24 * number),
    ...more,
    seasons: [],
    episodes: [],
    files: file
      ? [
          {
            id: id('file', number * 1000),
            titleId: id('title', number),
            episodeIds: [],
            path: `/media/films/${title} (${String(year)})/${title} (${String(year)}).mkv`,
            sizeBytes: 12 * gigabyte,
            quality: 'WEBDL-1080p',
            addedAt: ago(48),
            ...file,
          },
        ]
      : [],
  });

  /** `files` says what each episode has: a verdict, true for a file without one, or nothing. */
  const series = (
    number: number,
    mediaType: 'series' | 'anime',
    title: string,
    year: number,
    externalIds: object,
    seasons: { files: unknown[]; lastAired: number }[],
    more: object = {},
  ) => {
    const folder = `/media/${mediaType}/${title}`;
    let absolute = 0;
    const episodes = seasons.flatMap(({ files, lastAired }, seasonIndex) =>
      files.map((file, index) => {
        absolute += 1;
        return {
          file,
          episode: {
            id: id('episode', number * 1000 + absolute),
            titleId: id('title', number),
            seasonId: id('season', number * 10 + seasonIndex + 1),
            seasonNumber: seasonIndex + 1,
            episodeNumber: index + 1,
            ...(mediaType === 'anime' && { absoluteNumber: absolute }),
            title: `Episode ${String(index + 1)}`,
            airDate: day(lastAired - 7 * (files.length - 1 - index)),
            monitored: true,
            ...stamps(24 * number),
          },
        };
      }),
    );
    return {
      id: id('title', number),
      mediaType,
      title,
      year,
      runtimeMinutes: mediaType === 'anime' ? 24 : 50,
      originalLanguage: mediaType === 'anime' ? 'ja' : 'en',
      externalIds,
      alternativeTitles: [],
      monitored: true,
      waitForMatch: false,
      rootFolder: `/media/${mediaType}`,
      qualityProfileId: id('profile', mediaType === 'anime' ? 2 : 1),
      posterUrl: `/api/images/title-${String(number)}`,
      status: 'missing',
      ...(mediaType === 'anime' && { format: 'tv' }),
      ...stamps(24 * number),
      ...more,
      seasons: seasons.map(({ files }, index) => ({
        id: id('season', number * 10 + index + 1),
        titleId: id('title', number),
        seasonNumber: index + 1,
        monitored: true,
        episodeCount: files.length,
        ...stamps(24 * number),
      })),
      episodes: episodes.map(({ episode }) => episode),
      files: episodes
        .filter(({ file }) => file !== undefined)
        .map(({ file, episode }) => ({
          id: id('file', number * 1000 + episode.episodeNumber + episode.seasonNumber * 100),
          titleId: id('title', number),
          episodeIds: [episode.id],
          path: `${folder}/Season ${String(episode.seasonNumber)}/${title} S0${String(episode.seasonNumber)}E${String(episode.episodeNumber).padStart(2, '0')}.mkv`,
          sizeBytes: 1.4 * gigabyte,
          quality: 'WEBDL-1080p',
          ...(file !== true && { verdict: file }),
          addedAt: ago(72),
        })),
    };
  };

  const none = undefined;
  const titles = z.array(LibraryTitleDetailSchema).parse([
    film(
      1,
      'Dune: Part Two',
      2024,
      '693134',
      { runtimeMinutes: 166 },
      { quality: 'Remux-2160p', sizeBytes: 61 * gigabyte },
    ),
    film(2, 'Flow', 2024, '823219', { originalLanguage: 'lv', languagePreference: 'any' }),
    film(3, 'The Wild Robot', 2024, '1184918', { monitored: false }),
    film(4, 'A Film Out Next Week', now.getFullYear(), '900000001', { releaseDate: day(7) }),
    series(5, 'series', 'Severance', 2022, { tvdb: '371980', tmdb: '95396' }, [
      { files: Array(9).fill(true), lastAired: -900 },
      { files: [true, true, true, none, none, none], lastAired: 10 },
    ]),
    series(6, 'series', 'Andor', 2022, { tvdb: '393189', tmdb: '83867' }, [
      { files: Array(12).fill(true), lastAired: -700 },
    ]),
    // Mixed dubs: some episodes are dubbed, some turned out to be Japanese only.
    series(
      7,
      'anime',
      "Frieren: Beyond Journey's End",
      2023,
      { anilist: '154587', tvdb: '424536' },
      [
        {
          files: [
            english(0.99),
            english(0.99),
            japaneseOnly(0.98),
            english(0.97),
            japaneseOnly(0.99),
            none,
          ],
          lastAired: -200,
        },
      ],
      { originalTitle: '葬送のフリーレン', languagePreference: 'english_required' },
    ),
    series(8, 'anime', 'Dandadan', 2024, { anilist: '171018', tmdb: '240411' }, [
      { files: [english(0.96), english(0.95), none, none], lastAired: 4 },
    ]),
    series(
      9,
      'anime',
      'One Piece',
      1999,
      { anilist: '21', tvdb: '81797' },
      [{ files: Array(8).fill(japaneseOnly(0.99)), lastAired: -9000 }],
      { languagePreference: 'original_preferred' },
    ),
    // An anime film, which is with the films rather than the TV shows.
    series(
      10,
      'anime',
      'Look Back',
      2024,
      { anilist: '167143' },
      [{ files: [none], lastAired: -900 }],
      { format: 'movie', runtimeMinutes: 58 },
    ),
  ]);

  const names = new Map(titles.map((title) => [title.id as string, title.title]));
  const titleName = (number: number) => names.get(id('title', number));

  const indexerNames = ['Knaben', 'RuTor', 'The Pirate Bay', 'YTS', 'nekoBT', 'Nyaa'];
  const definitions = z.array(IndexerDefinitionSchema).parse(
    indexerNames.map((name) => ({
      id: name.toLowerCase().replaceAll(' ', '-'),
      name,
      baseUrl: `https://${name.toLowerCase().replaceAll(' ', '')}.example`,
    })),
  );
  const indexers = z.array(IndexerEntrySchema).parse([
    ...definitions.map((definition, index) => ({
      id: id('indexer', index + 1),
      name: definition.name,
      kind: 'definition',
      definitionId: definition.id,
      baseUrl: definition.baseUrl,
      hasApiKey: false,
      enabled: definition.name !== 'YTS',
      priority: index + 1,
      minSeeders: 1,
      useFlareSolverr: definition.name === 'RuTor',
      ...stamps(500),
      health:
        definition.name === 'RuTor'
          ? {
              status: 'failing',
              consecutiveFailures: 4,
              lastSuccessAt: ago(40),
              lastFailureAt: ago(1),
              lastError: 'Cloudflare challenge: FlareSolverr did not answer',
            }
          : { status: 'healthy', consecutiveFailures: 0, lastSuccessAt: ago(1), responseMs: 640 },
    })),
    {
      id: id('indexer', 7),
      name: 'My Torznab',
      kind: 'torznab',
      baseUrl: 'http://192.168.1.10:9117/torznab',
      hasApiKey: true,
      enabled: true,
      priority: 7,
      minSeeders: 3,
      useFlareSolverr: false,
      ...stamps(400),
      health: { status: 'unknown', consecutiveFailures: 0 },
    },
  ]);

  const release = (
    number: number,
    title: number,
    releaseName: string,
    indexer: number,
    sizeGb: number,
    seeders: number,
    parsed: object,
    maxGb = 4,
  ) => ({
    id: id('release', number),
    titleId: id('title', title),
    releaseName,
    parsed: {
      rawTitle: releaseName,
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
      ...parsed,
    },
    indexerId: id('indexer', indexer),
    detailsUrl: `https://indexer.example/torrent/${String(number)}`,
    infoHash: number.toString(16).padStart(40, 'a'),
    sizeBytes: Math.round(sizeGb * gigabyte),
    maxSizeBytes: maxGb * gigabyte,
    seeders,
    leechers: Math.round(seeders / 8),
    publishDate: ago(number * 5),
    createdAt: ago(1),
    ...judgements.get(number),
  });
  const frieren = { title: 'Frieren', seasons: [1], episodes: [6], resolution: 1080 };
  const releases = z.array(SearchReleaseSchema).parse([
    release(
      1,
      7,
      '[Judas] Frieren - S01E06 [1080p][HEVC x265 10bit][Dual-Audio][Eng-Subs]',
      6,
      0.9,
      412,
      { ...frieren, quality: 'WEBDL-1080p', releaseGroup: 'Judas', audioLanguages: ['en', 'ja'] },
    ),
    release(2, 7, '[Yameii] Frieren - S01E06 [English Dub] [CR WEB-DL 1080p]', 5, 1.4, 88, {
      ...frieren,
      quality: 'WEBDL-1080p',
      releaseGroup: 'Yameii',
      audioLanguages: ['en'],
    }),
    release(3, 7, '[FakeSubs] Frieren - 06 [Dual-Audio][1080p]', 6, 1.2, 530, {
      ...frieren,
      seasons: [],
      episodes: [],
      absoluteEpisodes: [6],
      quality: 'WEBRip-1080p',
      releaseGroup: 'FakeSubs',
    }),
    release(
      4,
      7,
      '[SubsPlease] Sousou no Frieren - 06 (1080p) [English-translated]',
      6,
      1.4,
      2210,
      {
        ...frieren,
        seasons: [],
        episodes: [],
        absoluteEpisodes: [6],
        quality: 'WEBDL-1080p',
        releaseGroup: 'SubsPlease',
        subtitleLanguages: ['en'],
      },
    ),
    release(
      5,
      7,
      'Frieren.S01E06.2160p.BluRay.REMUX.DUAL-GRP',
      1,
      23.5,
      12,
      { ...frieren, resolution: 2160, quality: 'Remux-2160p', releaseGroup: 'GRP' },
      20,
    ),
    release(
      6,
      2,
      'Flow.2024.2160p.WEB-DL.DDP5.1.H.265-GRP',
      1,
      23.5,
      41,
      {
        title: 'Flow',
        year: 2024,
        resolution: 2160,
        quality: 'WEBDL-2160p',
        releaseGroup: 'GRP',
      },
      20,
    ),
    release(
      7,
      2,
      'Flow.2024.1080p.BluRay.REMUX.AVC-GRP',
      3,
      18,
      9,
      {
        title: 'Flow',
        year: 2024,
        resolution: 1080,
        quality: 'Remux-1080p',
        releaseGroup: 'GRP',
      },
      15,
    ),
    release(8, 5, 'Severance.S02E04.1080p.WEB.H264-GRP', 1, 3.1, 640, {
      title: 'Severance',
      seasons: [2],
      episodes: [4],
      resolution: 1080,
      quality: 'WEBDL-1080p',
      releaseGroup: 'GRP',
    }),
    release(9, 8, '[Judas] Dandadan - S01E03 [1080p][Dual-Audio]', 6, 1.1, 204, {
      title: 'Dandadan',
      seasons: [1],
      episodes: [3],
      resolution: 1080,
      quality: 'WEBDL-1080p',
      releaseGroup: 'Judas',
      audioLanguages: ['en', 'ja'],
    }),
    release(10, 7, 'Sousou no Frieren - 06 RAW (BD 1080p x264 FLAC)', 6, 1.6, 95, {
      ...frieren,
      seasons: [],
      episodes: [],
      absoluteEpisodes: [6],
      quality: 'Bluray-1080p',
      audioLanguages: ['ja'],
    }),
  ]);
  const findRelease = (number: number) => {
    const found = releases.find((entry) => entry.id === id('release', number));
    if (!found) throw new Error(`no release ${String(number)}`);
    return found;
  };
  const entry = (
    number: number,
    score: number,
    reason: string,
    meetsRequirements: boolean,
    check?: object,
  ) => {
    const { sizeBytes, seeders, parsed } = findRelease(number);
    return {
      releaseId: id('release', number),
      score,
      reasons: [reason],
      ...(check && { verdict: check }),
      meetsRequirements,
      qualityName: parsed.quality,
      sizeBytes,
      seeders,
    };
  };

  const shortlist = {
    entries: z
      .array(ShortlistEntrySchema)
      .parse([
        entry(1, 92, 'Real dual audio from a group with a good record', true, frierenVerdicts.dual),
        entry(2, 85, 'English dub', true, frierenVerdicts.dub),
        entry(
          3,
          41,
          'Says Dual-Audio, but the file list has no English audio',
          false,
          frierenVerdicts.unsure,
        ),
      ]),
    rejected: z.array(ShortlistRejectedSchema).parse([
      { releaseId: id('release', 4), code: 'language', reason: 'Wrong language' },
      { releaseId: id('release', 10), code: 'language', reason: 'Japanese audio only' },
      { releaseId: id('release', 5), code: 'too_big', reason: 'Too big' },
    ]),
  };

  // Not in `releases`, so a search doesn't list it. Its download is in the queue, import failed.
  const andorRelease = SearchReleaseSchema.parse(
    release(20, 6, 'Andor.S02E03.1080p.DSNP.WEB-DL.DDP5.1.H.264-NTb', 1, 2.4, 310, {
      title: 'Andor',
      seasons: [2],
      episodes: [3],
      resolution: 1080,
      quality: 'WEBDL-1080p',
      releaseGroup: 'NTb',
    }),
  );
  const andorMissing =
    '/downloads/Andor.S02E03.1080p.DSNP.WEB-DL.DDP5.1.H.264-NTb.mkv is not there. If qBittorrent sees its files under another path, add a path mapping';
  const queueRelease = (number: number) => (number === 20 ? andorRelease : findRelease(number));
  const download = (
    number: number,
    title: number,
    releaseNumber: number,
    progress: number,
    status: string,
    more: object = {},
  ) => {
    const { sizeBytes, infoHash, releaseName } = queueRelease(releaseNumber);
    return {
      id: id('download', number),
      grabId: id('grab', number),
      titleId: id('title', title),
      titleName: titleName(title),
      releaseId: id('release', releaseNumber),
      infoHash,
      torrentName: releaseName,
      sizeBytes,
      downloadedBytes: Math.round(sizeBytes * progress),
      progress,
      status,
      downloadBytesPerSecond: 0,
      ...stamps(number),
      ...more,
    };
  };
  const queue = z.array(QueueItemSchema).parse([
    download(1, 5, 8, 0.35, 'downloading', {
      downloadBytesPerSecond: 9_000_000,
      etaSeconds: 224,
      seeders: 640,
      pick: { pickedBy: 'rules', reason: 'Good quality and plenty of seeders' },
    }),
    // Its name promises English audio. The check after the download finds only Japanese.
    download(2, 7, 3, 0.7, 'downloading', {
      downloadBytesPerSecond: 4_000_000,
      etaSeconds: 90,
      seeders: 530,
      pick: { pickedBy: 'user', reason: 'You grabbed it from an interactive search' },
    }),
    download(3, 8, 9, 0.02, 'stalled', {
      seeders: 0,
      pick: {
        pickedBy: 'ai',
        reason:
          'The only Dual-Audio release, from Judas, whose dual-audio claims nearly always hold',
      },
    }),
    // Waits for a download slot in qBittorrent.
    download(4, 2, 6, 0, 'queued', { seeders: 41 }),
    // Downloaded, but the import couldn't find the files. "Retry import" imports it.
    download(5, 6, 20, 1, 'seeding', {
      seeders: 310,
      error: `Import failed: ${andorMissing}`,
      importResult: {
        id: id('import', 5),
        downloadItemId: id('download', 5),
        grabId: id('grab', 5),
        titleId: id('title', 6),
        status: 'failed',
        files: [],
        error: andorMissing,
        createdAt: ago(1),
      },
    }),
  ]);

  /** An offer from a release that isn't in `releases`, so an interactive search doesn't list it. */
  const offer = (
    found: (typeof releases)[number],
    score: number,
    reason: string,
    meetsRequirements = true,
  ) => ({
    releaseId: found.id,
    score,
    reasons: [reason],
    ...(found.verdict && { verdict: found.verdict }),
    meetsRequirements,
    qualityName: found.parsed.quality,
    sizeBytes: found.sizeBytes,
    seeders: found.seeders,
  });
  const judgedRelease = (
    base: ReturnType<typeof release>,
    verdictOf: object,
    languageMatch: string,
  ) => SearchReleaseSchema.parse({ ...base, verdict: verdictOf, languageMatch });

  // Ten for Frieren's episode 6, for the AI-unreachable item: three from the shortlist and seven more.
  const frierenMore = [
    [
      11,
      '[Erai-raws] Sousou no Frieren - 06 [1080p][Multiple Subtitle][Dual Audio]',
      6,
      1.4,
      640,
      'WEBDL-1080p',
      'Erai-raws',
      frierenVerdicts.dual,
    ],
    [
      12,
      '[EMBER] Frieren - S01E06 [1080p][Dual Audio][HEVC WEBRip]',
      6,
      0.6,
      220,
      'WEBRip-1080p',
      'EMBER',
      frierenVerdicts.dual,
    ],
    [
      13,
      'Frieren.Beyond.Journeys.End.S01E06.1080p.CR.WEB-DL.DUAL.AAC2.0.H.264-VARYG',
      1,
      1.4,
      310,
      'WEBDL-1080p',
      'VARYG',
      frierenVerdicts.remux,
    ],
    [
      14,
      '[Yameii] Frieren - S01E06 [English Dub] [CR WEB-DL 720p]',
      5,
      0.7,
      60,
      'WEBDL-720p',
      'Yameii',
      frierenVerdicts.dub,
    ],
    [
      15,
      '[ASW] Frieren - 06 [1080p HEVC x265 10Bit][AAC] Dual',
      6,
      0.4,
      95,
      'WEBRip-1080p',
      'ASW',
      frierenVerdicts.dual,
    ],
    [
      16,
      'Frieren.Beyond.Journeys.End.S01E06.720p.WEB.DUAL-NanDesuKa',
      1,
      0.8,
      44,
      'WEBDL-720p',
      'NanDesuKa',
      frierenVerdicts.remux,
    ],
    [
      17,
      '[Anime Time] Frieren - 06 [Dual Audio][1080p][HEVC 10bit x265][AAC]',
      5,
      0.5,
      20,
      'WEBRip-1080p',
      'Anime Time',
      frierenVerdicts.dual,
    ],
  ] as const;
  const frierenOffers = frierenMore.map(
    ([number, name, indexer, sizeGb, seeders, quality, releaseGroup, check]) =>
      judgedRelease(
        release(number, 7, name, indexer, sizeGb, seeders, {
          ...frieren,
          quality,
          releaseGroup,
          audioLanguages: check.audioLanguages,
        }),
        check,
        'match',
      ),
  );
  const frierenReason: Record<number, string> = {
    11: 'Dual audio from Erai-raws, with plenty of seeders',
    12: 'Small HEVC dual audio from a group that is usually right',
    13: 'The name says DUAL; a Crunchyroll WEB-DL',
    14: 'English dub, but only 720p',
    15: 'Very small HEVC encode, dual audio',
    16: 'Dual audio, but only 720p and few seeders',
    17: 'Dual audio, very few seeders',
  };
  const aiShortlist = [
    entry(1, 92, 'Real dual audio from a group with a good record', true, frierenVerdicts.dual),
    offer(frierenOffers[0] ?? findRelease(1), 88, frierenReason[11] ?? ''),
    entry(2, 85, 'English dub', true, frierenVerdicts.dub),
    ...frierenOffers
      .slice(1)
      .map((found, index) =>
        offer(found, [84, 82, 71, 68, 63, 59][index] ?? 50, frierenReason[index + 12] ?? ''),
      ),
    entry(
      3,
      41,
      'Says Dual-Audio, but the file list has no English audio',
      false,
      frierenVerdicts.unsure,
    ),
  ];

  const severanceNext = SearchReleaseSchema.parse(
    release(18, 5, 'Severance.S02E05.1080p.ATVP.WEB-DL.DDP5.1.Atmos.H.264-FLUX', 1, 3.6, 812, {
      title: 'Severance',
      seasons: [2],
      episodes: [5],
      resolution: 1080,
      quality: 'WEBDL-1080p',
      releaseGroup: 'FLUX',
    }),
  );
  const dandadanCheck = judged('downloaded_file_check', [
    ['release_name', ['en', 'ja'], [], 0.85, 'The name says Dual Audio', 'Dual Audio'],
    [
      'downloaded_file_check',
      ['ja'],
      ['en'],
      0.98,
      'The file has one audio track, in Japanese, and English subtitles',
      'Dandadan - 04 [1080p].mkv: audio jpn; subtitles eng',
    ],
  ]);
  const dandadanFour = judgedRelease(
    release(19, 8, '[Anime Time] Dandadan - 04 [1080p][Dual Audio][HEVC 10bit x265]', 5, 0.6, 150, {
      title: 'Dandadan',
      seasons: [1],
      episodes: [4],
      resolution: 1080,
      quality: 'WEBRip-1080p',
      releaseGroup: 'Anime Time',
      audioLanguages: ['en', 'ja'],
    }),
    dandadanCheck,
    'no_match',
  );

  const attention = z.array(AttentionEntrySchema).parse([
    {
      id: id('attention', 1),
      titleId: id('title', 2),
      titleName: titleName(2),
      kind: 'nothing_meets_requirements',
      // As the orchestrator writes it, with the AI's one-line comparison at the end.
      message:
        'None of the 9 releases found meets the requirements. The nearest are offered. Both are over the limit, the 1080p Remux by 3 GB and the 2160p WEB-DL by 3.5 GB; the Remux looks nearly as good on most screens.',
      offers: [
        entry(6, 60, '3.5 GB over the 20 GB limit', false),
        entry(7, 58, '3 GB over the 15 GB limit', false),
      ],
      releases: [findRelease(6), findRelease(7)],
      resolved: false,
      ...stamps(3),
    },
    {
      id: id('attention', 2),
      titleId: id('title', 7),
      titleName: titleName(7),
      kind: 'ai_unreachable',
      message:
        'No AI answered (the local model timed out after 30 seconds) and Auto-pick closest match is off, so the shortlist waits for a choice',
      offers: aiShortlist,
      releases: [findRelease(1), findRelease(2), findRelease(3), ...frierenOffers],
      resolved: false,
      ...stamps(5),
    },
    {
      id: id('attention', 3),
      titleId: id('title', 8),
      titleName: titleName(8),
      kind: 'low_confidence',
      message: 'Probably dubbed, but the file list does not confirm it.',
      confidence: 0.58,
      releaseId: id('release', 9),
      verdict: english(0.58, 'release_name'),
      offers: [entry(9, 70, 'The name says Dual-Audio', true, english(0.58, 'release_name'))],
      releases: [findRelease(9)],
      resolved: false,
      ...stamps(8),
    },
    {
      id: id('attention', 4),
      titleId: id('title', 5),
      titleName: titleName(5),
      kind: 'vpn_check_failed',
      message: 'qBittorrent was not bound to wg0, so nothing was sent.',
      offers: [],
      releases: [],
      resolved: true,
      resolvedAt: ago(50),
      ...stamps(52),
    },
    {
      id: id('attention', 5),
      kind: 'disk_space_low',
      message: '/downloads has 95 GB left.',
      offers: [],
      releases: [],
      resolved: false,
      ...stamps(12),
    },
    {
      id: id('attention', 6),
      titleId: id('title', 5),
      titleName: titleName(5),
      kind: 'approval_required',
      message: `"Always ask" is on. V2 would grab ${severanceNext.releaseName}: WEB-DL 1080p from FLUX, with the most seeders`,
      releaseId: severanceNext.id,
      offers: [offer(severanceNext, 90, 'WEB-DL 1080p from FLUX, with the most seeders')],
      releases: [severanceNext],
      resolved: false,
      ...stamps(1),
    },
    {
      id: id('attention', 7),
      titleId: id('title', 8),
      titleName: titleName(8),
      kind: 'failed_check',
      // Its download has since gone from qBittorrent, so "keep anyway" has nothing to import.
      message: 'The file has only Japanese audio, but its name promised Dual Audio.',
      releaseId: dandadanFour.id,
      verdict: dandadanCheck,
      offers: [],
      releases: [dandadanFour],
      resolved: false,
      ...stamps(2),
    },
    {
      id: id('attention', 8),
      kind: 'vpn_check_failed',
      message:
        "qBittorrent is not bound to wg0. ArrHub won't send qBittorrent anything until this is fixed",
      offers: [],
      releases: [],
      resolved: false,
      ...stamps(6),
    },
    {
      id: id('attention', 9),
      indexerId: id('indexer', 2),
      kind: 'indexer_failing',
      message: 'RuTor failed 4 times in a row: Cloudflare challenge: FlareSolverr did not answer',
      offers: [],
      releases: [],
      resolved: false,
      ...stamps(10),
    },
    {
      // Found by the library scan: two episodes already in the library are Japanese only.
      id: id('attention', 10),
      titleId: id('title', 7),
      titleName: titleName(7),
      kind: 'library_mismatch',
      message:
        "2 files in the library don't meet the language preference. S01E03: the file has Japanese audio and English subtitles, but English audio is wanted",
      confidence: 0.98,
      verdict: japaneseOnly(0.98),
      offers: [],
      releases: [],
      resolved: false,
      ...stamps(20),
    },
    {
      // To show the kind. The server resolves it once each type has a folder, as the mock does on
      // the next settings change.
      id: id('attention', 11),
      kind: 'media_folder_missing',
      message:
        'Choose an anime folder in Settings > Media folders. Anime downloads are not imported until there is one.',
      offers: [],
      releases: [],
      resolved: false,
      ...stamps(25),
    },
    {
      // The library folder is its own mount, so downloads beside it can't be hard-linked.
      id: id('attention', 12),
      kind: 'hard_links_unavailable',
      message:
        'Downloads will be copied, not hard-linked: /srv/downloads and the film folder /srv/media/Movies are the same disk, but ArrHub sees them as separate mounts. Give the install one --media folder that holds both, such as --media /srv.',
      offers: [],
      releases: [],
      resolved: false,
      ...stamps(26),
    },
  ]);

  const history = z.array(HistoryEntrySchema).parse(
    (
      [
        ['grabbed', 5, 8, 'Severance.S02E04.1080p.WEB.H264-GRP'],
        ['imported', 1, undefined, 'Dune Part Two (2024) imported'],
        ['language_check_passed', 8, 9, 'English and Japanese audio found'],
        ['language_check_failed', 7, 3, 'Only Japanese audio found'],
        ['blocklisted', 7, 4, 'Wrong language'],
        ['download_failed', 2, 7, 'No progress for 6 hours'],
        ['import_failed', 6, undefined, 'Not enough disk space'],
      ] as const
    ).map(([type, title, releaseNumber, message], index) => ({
      id: id('history', index + 1),
      type,
      titleId: id('title', title),
      titleName: titleName(title),
      ...(releaseNumber && { releaseId: id('release', releaseNumber) }),
      message,
      createdAt: ago(index * 7 + 1),
    })),
  );

  const blocklist = z.array(BlocklistEntrySchema).parse([
    {
      id: id('blocklist', 1),
      releaseId: id('release', 4),
      releaseName: findRelease(4).releaseName,
      infoHash: findRelease(4).infoHash,
      indexerId: findRelease(4).indexerId,
      titleId: id('title', 7),
      reason: 'bad_language',
      note: 'Subtitles only',
      createdAt: ago(29),
    },
    {
      id: id('blocklist', 2),
      releaseId: id('release', 7),
      releaseName: findRelease(7).releaseName,
      infoHash: findRelease(7).infoHash,
      indexerId: findRelease(7).indexerId,
      titleId: id('title', 2),
      reason: 'no_seeds',
      createdAt: ago(36),
    },
  ]);

  const catalogue = z.array(MetadataResultSchema).parse(
    (
      [
        ['film', 'Spirited Away', 2001, { tmdb: '129' }],
        ['film', 'Arrival', 2016, { tmdb: '329865' }],
        ['film', 'Sinners', 2025, { tmdb: '1233413' }],
        ['series', 'Shōgun', 2024, { tmdb: '126308' }],
        ['series', 'The Bear', 2022, { tmdb: '136315' }],
        ['anime', 'Delicious in Dungeon', 2024, { anilist: '153518' }],
        ['anime', 'The Apothecary Diaries', 2023, { anilist: '161645' }],
        ['anime', 'Spy x Family', 2022, { anilist: '140960' }],
      ] as const
    ).map(([mediaType, title, year, externalIds], index) => ({
      mediaType,
      title,
      year,
      externalIds,
      overview: `A short description of ${title}.`,
      posterUrl: `/api/images/catalogue-${String(index + 1)}`,
    })),
  );

  const qualityNames = [
    ['HDTV-720p', 720, 'hdtv', 30],
    ['WEBDL-720p', 720, 'web', 40],
    ['HDTV-1080p', 1080, 'hdtv', 60],
    ['WEBRip-1080p', 1080, 'webrip', 80],
    ['WEBDL-1080p', 1080, 'web', 80],
    ['Bluray-1080p', 1080, 'bluray', 120],
    ['Remux-1080p', 1080, 'remux', 250],
    ['WEBDL-2160p', 2160, 'web', 200],
    ['Bluray-2160p', 2160, 'bluray', 300],
    ['Remux-2160p', 2160, 'remux', 600],
  ] as const;
  const profile = (number: number, name: string, qualities: string[], best: string) => ({
    id: id('profile', number),
    name,
    allowedQualities: qualities,
    sizeLimits: qualityNames
      .filter(([quality]) => qualities.includes(quality))
      .map(([quality, , , max]) => ({
        quality,
        minMbPerMinute: 5,
        preferredMbPerMinute: max / 2,
        maxMbPerMinute: max,
      })),
    upgradeUntilQuality: best,
    allowUpgrades: true,
    ...stamps(900),
  });

  const disks: DiskSpace[] = [
    { path: '/media', freeBytes: 820 * gigabyte, totalBytes: 8000 * gigabyte },
    { path: '/downloads', freeBytes: 95 * gigabyte, totalBytes: 1000 * gigabyte },
  ];
  // Fake cleanup suggestions. Accepting the torrent goes through the queue's remove route.
  const cleanup: CleanupSuggestion[] = z.array(CleanupSuggestionSchema).parse([
    {
      kind: 'seeded_torrent',
      id: `seeded_torrent:${id('download', 9)}`,
      titleId: id('title', 1),
      titleName: titleName(1),
      reason: 'It has seeded to a ratio of 2.40, past the target of 2. Its library files stay.',
      reclaimableBytes: 18 * gigabyte,
      downloadItemId: id('download', 9),
      torrentName: 'Dune.Part.Two.2024.2160p.UHD.BluRay.x265-GRP',
      ratio: 2.4,
      seedingSeconds: 9 * 86_400,
    },
    {
      kind: 'superseded_file',
      id: 'superseded_file:/media/Films/Dune Part Two (2024)/Dune Part Two (2024) 1080p.mkv',
      titleId: id('title', 1),
      titleName: titleName(1),
      reason: 'A later import replaced it, but the old file is still on disk',
      reclaimableBytes: 9 * gigabyte,
      path: '/media/Films/Dune Part Two (2024)/Dune Part Two (2024) 1080p.mkv',
      replacedAt: ago(30),
    },
  ]);
  const language: LanguageSettings = {
    libraryDefault: 'any',
    animeDefault: 'english_preferred',
    confidenceThreshold: 0.8,
  };
  const mcp: McpConfig = { hasToken: false, homeNetworkOnly: true, dailyGrabCap: 10 };

  return {
    titles,
    releases,
    shortlist,
    /** What the AI model says when it picks a release. Without one, the rules pick. */
    aiPicks: [
      {
        releaseId: id('release', 1),
        reason:
          'Real dual audio from Judas, whose dual-audio claims held 41 times in 42, with the most seeders of the three',
        confidence: 0.91,
      },
    ],
    searches: [] as Search[],
    // Smaller copies for phones. The simulation makes them.
    copies: [] as Copy[],
    copySettings: { keepDays: 7, maxCacheGb: 50 },
    queue,
    attention,
    history,
    blocklist,
    catalogue,
    indexers,
    definitions,
    disks,
    cleanup,
    language,
    mcp,
    qualities: z.array(QualitySchema).parse(
      qualityNames.map(([name, resolution, source], order) => ({
        name,
        resolution,
        source,
        order,
      })),
    ),
    profiles: z.array(QualityProfileSchema).parse([
      profile(
        1,
        'Best available',
        qualityNames.map(([name]) => name),
        'Remux-2160p',
      ),
      profile(2, '1080p', ['WEBRip-1080p', 'WEBDL-1080p', 'Bluray-1080p'], 'Bluray-1080p'),
    ]),
    reputation: z.array(ReputationSchema).parse([
      {
        kind: 'release_group',
        key: 'Judas',
        claim: 'dual_audio',
        correct: 41,
        wrong: 1,
        updatedAt: ago(30),
      },
      {
        kind: 'release_group',
        key: 'Yameii',
        claim: 'dual_audio',
        correct: 18,
        wrong: 0,
        updatedAt: ago(60),
      },
      {
        kind: 'release_group',
        key: 'FakeSubs',
        claim: 'dual_audio',
        correct: 2,
        wrong: 9,
        updatedAt: ago(20),
      },
      {
        kind: 'indexer',
        key: id('indexer', 6),
        claim: 'dual_audio',
        correct: 120,
        wrong: 14,
        updatedAt: ago(20),
      },
    ]),
    devices: z.array(DeviceSchema).parse([
      {
        id: id('device', 1),
        name: 'iPhone',
        platform: 'iOS',
        lastSeenAt: ago(1),
        revoked: false,
        createdAt: ago(700),
      },
      {
        id: id('device', 2),
        name: 'Laptop',
        platform: 'Windows',
        lastSeenAt: ago(20),
        revoked: false,
        createdAt: ago(600),
      },
      { id: id('device', 3), name: 'Old tablet', revoked: true, createdAt: ago(2000) },
    ]),
    settings: SettingsSchema.parse({
      mediaFolders: [
        { mediaType: 'film', path: '/media/films' },
        { mediaType: 'series', path: '/media/series' },
        { mediaType: 'anime', path: '/media/anime' },
      ],
      pathMappings: [{ downloadClientPath: '/data/torrents', serverPath: '/downloads' }],
      defaultQualityProfiles: {
        film: id('profile', 1),
        series: id('profile', 1),
        anime: id('profile', 2),
      },
      flareSolverrUrl: 'http://192.168.1.10:8191',
      seedRatio: 2,
      seedMinutes: 10_080,
      addresses: { lan: 'http://192.168.1.10:4848', tailscale: 'https://media.example.ts.net' },
    }),
    downloadClient: DownloadClientConfigSchema.parse({
      baseUrl: 'http://192.168.1.10:8080',
      username: 'admin',
      hasPassword: true,
      vpnInterface: 'wg0',
      categories: { film: 'v2-film', series: 'v2-series', anime: 'v2-anime' },
    }),
    ai: AiConfigSchema.parse({
      local: {
        protocol: 'openai',
        baseUrl: 'http://127.0.0.1:11434/v1',
        model: 'qwen3:14b',
        hasApiKey: false,
      },
      fallback: 'none',
      timeoutSeconds: 30,
      autoGrab: 'when_confident',
      autoPickClosest: true,
    }),
  };
};
export type MockState = ReturnType<typeof createSeed>;
