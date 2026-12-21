// The world the MCP usability eval (packages/mcp/eval) runs in: the whole server in process, with
// a database in memory seeded from the eval's fixtures, and fakes for the indexer, qBittorrent,
// AniList and TMDB. Nothing reaches the network, and the server never listens, so no job runs.
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { IndexerIdSchema, InfoHashSchema } from '@arrhub/contracts';
import type { IndexerQuery, IndexerResult, MetadataTitle, Title } from '@arrhub/contracts';
import {
  FakeDownloadClient,
  FakeIndexerProvider,
  FakeMetadataProvider,
} from '@arrhub/contracts/fakes';
import { loadTools } from '@arrhub/mcp';
import type { Tool } from '@arrhub/mcp';
import {
  fixtureAnime,
  fixtureDownloads,
  fixtureReleases,
  fixtureTmdbFilms,
} from '@arrhub/mcp/eval';
import type { EvalWorld, WorldFacts } from '@arrhub/mcp/eval';
import { grabTag } from '@arrhub/search';
import { loadFeatures } from '../src/app/feature.js';
import type { Feature, FeatureContext } from '../src/app/feature.js';
import { createBlocklistFeature } from '../src/routes/blocklist/index.js';
import { createChatTools } from '../src/routes/chat/tools.js';
import { FakeAniList } from '../src/routes/discovery/fakes.js';
import { createDownloadClientFeature } from '../src/routes/download-client/index.js';
import { createInternalApi } from '../src/routes/mcp/internal-api.js';
import { createQueueFeature } from '../src/routes/queue/index.js';
import { generalSettingsKey } from '../src/routes/queue/importer.js';
import { asAdmin, createTestApp } from '../src/testing/app.js';

const indexerId = IndexerIdSchema.parse('00000000-0000-4000-8000-0000000000e1');
const animeCategory = 5070;
const gb = 1024 ** 3;

const hashOf = (releaseName: string) =>
  InfoHashSchema.parse(Buffer.from(releaseName).toString('hex').padEnd(40, '0').slice(0, 40));

const indexerResult = (release: (typeof fixtureReleases)[number]): IndexerResult => ({
  releaseName: release.releaseName,
  indexerId,
  downloadUrl: `magnet:?xt=urn:btih:${hashOf(release.releaseName)}`,
  sizeBytes: Math.round(release.sizeGb * gb),
  seeders: release.seeders,
  categories: [animeCategory],
  attributes: release.language ? { language: release.language } : {},
});

/** The releases for the anime the query names. */
const resultsFor = (query: IndexerQuery): IndexerResult[] => {
  const asked = (query.kind === 'text' ? query.text : query.title).toLowerCase();
  return fixtureReleases
    .filter(({ title }) => {
      const anime = fixtureAnime.find(({ key }) => key === title);
      return anime !== undefined && asked.includes(anime.name.toLowerCase());
    })
    .map(indexerResult);
};

const tmdbTitles: MetadataTitle[] = fixtureTmdbFilms.map((film) => ({
  mediaType: 'film',
  title: film.name,
  year: film.year,
  overview: film.overview,
  externalIds: { tmdb: film.tmdbId },
  alternativeTitles: [],
}));

const aniListTitle = (anime: (typeof fixtureAnime)[number]): MetadataTitle => ({
  mediaType: 'anime',
  title: anime.name,
  year: anime.year,
  format: anime.format,
  externalIds: { anilist: anime.anilistId },
  alternativeTitles: [],
});

export interface ServerWorldOptions {
  /** Left out, the tools in the MCP package's tools folder. */
  tools?: readonly Tool[];
}

/**
 * A fresh server for one run of one scenario. Every write tool asks to confirm (`always_ask`), and
 * "search again" after a report is recorded, not run, so nothing happens behind the run's back.
 */
export const startServerWorld = async ({ tools }: ServerWorldOptions = {}): Promise<EvalWorld> => {
  const folder = await mkdtemp(join(tmpdir(), 'arrhub-mcp-eval-'));
  const downloads = join(folder, 'downloads');
  const library = join(folder, 'library');
  const client = new FakeDownloadClient();
  const searchedAgain: unknown[] = [];
  const searchAgain = (target: unknown) => {
    searchedAgain.push(target);
  };

  const features = new Map<string, Feature>(
    await loadFeatures(join(import.meta.dirname, '../src/routes')),
  );
  // The chat is the eval itself; the AI panel's routes aren't needed.
  features.delete('chat');
  features.set(
    'download-client',
    createDownloadClientFeature(() => ({
      client,
      vpn: { check: () => Promise.resolve({ ok: true, message: 'Bound', checkedHere: true }) },
    })),
  );
  features.set('blocklist', createBlocklistFeature({ searchAgain }));
  features.set(
    'queue',
    createQueueFeature(
      { searchAgain },
      { probe: () => Promise.reject(new Error('there is no ffprobe in the eval')) },
    ),
  );
  features.set('metadata-tmdb', ({ registry }) => {
    registry.metadata.register(
      new FakeMetadataProvider({ entries: tmdbTitles.map((title) => ({ title })) }),
    );
  });
  features.set('metadata-anilist', ({ registry }) => {
    registry.metadata.register(
      new FakeAniList(
        fixtureAnime.map((anime) => ({
          title: aniListTitle(anime),
          genres: anime.genres,
          ...(anime.likes && { likes: anime.likes }),
          children: {
            kind: 'episodes' as const,
            seasons: [{ seasonNumber: 1, episodeCount: 2 }],
            episodes: [1, 2].map((episodeNumber) => ({
              seasonNumber: 1,
              episodeNumber,
              absoluteNumber: episodeNumber,
            })),
          },
        })),
      ),
    );
  });
  const indexerFeature = features.get('indexers');
  let auth: FeatureContext['auth'] | undefined;
  features.set('indexers', async (context) => {
    auth = context.auth;
    await indexerFeature?.(context);
    context.registry.indexers.register(
      new FakeIndexerProvider({
        indexerId,
        capabilities: {
          categories: [{ id: animeCategory, name: 'Anime', mediaTypes: ['anime'], platforms: [] }],
          filmIds: [],
          episodeIds: [],
        },
        results: resultsFor,
      }),
    );
  });

  const server = await createTestApp({
    config: { mediaRoots: [library], defaultIndexers: false },
    features: Object.fromEntries(features),
  });
  const { app, database } = server;
  const close = async () => {
    await app.close();
    await rm(folder, { recursive: true, force: true });
  };

  const titles = new Map<string, Title>();
  try {
    const send = async (method: 'GET' | 'PATCH' | 'POST', url: string, payload?: object) => {
      const response = await app.inject({
        method,
        url,
        headers: asAdmin,
        ...(payload && { payload }),
      });
      if (response.statusCode >= 400) {
        throw new Error(
          `${method} ${url} answered ${String(response.statusCode)}: ${response.body}`,
        );
      }
    };
    await send('PATCH', '/api/download-client', { baseUrl: 'http://127.0.0.1:8080' });
    database.settings.set(generalSettingsKey, {
      pathMappings: [{ downloadClientPath: '/data/torrents', serverPath: downloads }],
      mediaFolders: [{ mediaType: 'anime', path: join(library, 'Anime') }],
    });
    // No model of ArrHub's own: the eval's model is the only one. Every grab asks.
    database.ai.save({
      fallback: 'none',
      timeoutSeconds: 30,
      autoGrab: 'always_ask',
      autoPickClosest: true,
    });

    // The library: the anime marked inLibrary, each with season 1's two episodes, monitored.
    for (const anime of fixtureAnime.filter(({ inLibrary }) => inLibrary)) {
      const title = database.titles.create({
        mediaType: 'anime',
        title: anime.name,
        year: anime.year,
        runtimeMinutes: 24,
        alternativeTitles: [],
        externalIds: { anilist: anime.anilistId },
        monitored: true,
        waitForMatch: false,
      });
      database.seasons.upsert(title.id, [{ seasonNumber: 1, monitored: true, episodeCount: 2 }]);
      database.episodes.upsert(title.id, [
        { seasonNumber: 1, episodeNumber: 1, absoluteNumber: 1, monitored: true },
        { seasonNumber: 1, episodeNumber: 2, absoluteNumber: 2, monitored: true },
      ]);
      titles.set(anime.key, title);
    }

    // The queue: a grab and a torrent for each fixture download, read in by one importer poll.
    for (const seed of fixtureDownloads) {
      const title = titles.get(seed.title);
      if (!title) throw new Error(`the download ${seed.key} has no library title`);
      const hash = hashOf(seed.releaseName);
      const release = database.releases.record({
        parsed: {
          rawTitle: seed.releaseName,
          title: title.title,
          alternativeTitles: [],
          seasons: [1],
          episodes: [2],
          absoluteEpisodes: [],
          complete: false,
          quality: 'webdl-1080p',
          releaseGroup: seed.releaseName.slice(1, seed.releaseName.indexOf(']')),
          audioLanguages: [],
          subtitleLanguages: [],
          languageTokens: ['Dual-Audio'],
          proper: false,
          repack: false,
        },
        titleId: title.id,
        releaseName: seed.releaseName,
        indexerId,
        downloadUrl: `magnet:?xt=urn:btih:${hash}`,
        infoHash: hash,
        sizeBytes: gb,
        categories: [animeCategory],
        attributes: {},
      });
      const grab = database.grabs.create({
        titleId: title.id,
        releaseId: release.id,
        magnetUri: `magnet:?xt=urn:btih:${hash}`,
        infoHash: hash,
        status: 'sent',
      });
      await client.add({
        source: { kind: 'magnet', magnetUri: `magnet:?xt=urn:btih:${hash}` },
        mode: 'start',
        category: 'arrhub-anime',
        tags: [grabTag(grab.id)],
      });
      const file = { path: `${seed.releaseName}/${seed.releaseName}.mkv`, sizeBytes: gb };
      client.setFiles(hash, [file]);
      client.update(hash, {
        torrentName: seed.releaseName,
        savePath: '/data/torrents',
        progress: seed.progress,
        sizeBytes: gb,
        downloadedBytes: Math.round(seed.progress * gb),
        ...(seed.progress === 1
          ? { status: 'seeding' }
          : { status: 'downloading', downloadSpeed: 4 * 1024 ** 2 }),
      });
      const path = join(downloads, ...file.path.split('/'));
      await mkdir(join(path, '..'), { recursive: true });
      await writeFile(path, 'video');
    }
    await app.importer.poll();
  } catch (error) {
    await close();
    throw error;
  }

  if (!auth) {
    await close();
    throw new Error('the indexers feature did not load');
  }
  const chatTools = createChatTools({
    tools: tools ?? (await loadTools()),
    api: createInternalApi(app, auth.createInternalToken()),
  });
  // Taken now, as a reported download leaves the queue.
  const downloadIds = Object.fromEntries(
    fixtureDownloads.flatMap((seed) => {
      const item = database.downloads
        .list()
        .find(
          (download) => database.releases.get(download.releaseId)?.releaseName === seed.releaseName,
        );
      return item ? [[seed.key, item.id]] : [];
    }),
  );
  const seeded = new Set<string>(fixtureDownloads.map(({ releaseName }) => releaseName));

  const facts = (): WorldFacts => {
    const releaseName = (releaseId: string) =>
      database.releases.get(releaseId as never)?.releaseName;
    const titleIds = Object.fromEntries([...titles].map(([key, title]) => [key, title.id]));
    const grabbed = [...titles.values()]
      .flatMap((title) => database.grabs.list({ titleId: title.id }))
      .map((grab) => releaseName(grab.releaseId) ?? grab.releaseId)
      .filter((name) => !seeded.has(name));
    return {
      titleIds,
      downloadIds,
      grabbed,
      blocklisted: database.blocklist.list().map((entry) => entry.releaseName),
      searchedAgain: searchedAgain.length,
      releaseName,
    };
  };

  return { tools: chatTools, facts: () => Promise.resolve(facts()), close };
};
