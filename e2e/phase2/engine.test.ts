// The phase 2 releases through the real language engine, without the stack: the fake indexer, the
// real Torznab client, stages 1 and 2 as search runs them, stage 5 on the tracks each test video
// is made with, and the AI pick against the fake model. It checks that the releases test what
// they say they do, before CI spends a stack run on them.
import { IndexerIdSchema, LanguageCodeSchema, ReleaseIdSchema } from '@arrhub/contracts';
import type {
  LanguageCode,
  LanguageStageRelease,
  LanguageVerdict,
  MediaInfo,
  ReleaseId,
} from '@arrhub/contracts';
import { AiPick, HttpAiClient } from '@arrhub/ai';
import type { AiPickCandidate } from '@arrhub/ai';
import { TorznabIndexer } from '@arrhub/indexers';
import {
  decide,
  DownloadedFileStage,
  IndexerMetadataStage,
  LanguagePipeline,
  ReleaseNameStage,
} from '@arrhub/language';
import { animeReleaseParser } from '@arrhub/parser';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startIndexer } from '../src/indexer.js';
import type { Running } from '../src/http.js';
import { makeTorrent } from '../src/torrent.js';
import type { VideoTracks } from '../src/video.js';
import { startFakeAi } from './fake-ai.js';
import type { FakeAi } from './fake-ai.js';
import { anime, englishTranslated, metadataCanary, releases } from './releases.js';
import type { Phase2Release, ReleaseKey } from './releases.js';

// The port range kept for this work's servers.
const indexerPort = 4563;
const aiPort = 4564;
const switchedOffPort = 4566;

const indexerId = IndexerIdSchema.parse('00000000-0000-4000-8000-0000000000e2');
const threshold = 0.8;
const ja = LanguageCodeSchema.parse('ja');
const preference = 'english_preferred';
const title = {
  mediaType: 'anime',
  title: anime.title,
  year: anime.year,
  originalLanguage: ja,
} as const;
const byName = new Map(
  Object.entries(releases).map(([key, release]) => [release.releaseName, key]),
);

let indexer: Running;
let found: Map<ReleaseKey, LanguageStageRelease>;

beforeAll(async () => {
  const listings = Object.values(releases).map((release: Phase2Release) => {
    const torrent = makeTorrent(
      `${release.releaseName}.mkv`,
      Buffer.from(release.releaseName),
      'http://127.0.0.1:1/announce',
    );
    return {
      name: release.releaseName,
      category: release.category,
      ...(release.extraCategories && { extraCategories: release.extraCategories }),
      sizeBytes: release.listedBytes,
      ...(release.seeders !== undefined && { seeders: release.seeders }),
      ...(release.details !== undefined && { details: release.details }),
      infoHash: torrent.infoHash,
      file: torrent.file,
    };
  });
  indexer = await startIndexer(listings, { port: indexerPort, categories: [englishTranslated] });
  const torznab = new TorznabIndexer({ indexerId, baseUrl: indexer.url, minIntervalMs: 0 });
  const results = await torznab.search({
    kind: 'episode',
    mediaType: 'anime',
    title: anime.title,
    season: 1,
  });
  found = new Map(
    results.map((result, index): [ReleaseKey, LanguageStageRelease] => {
      const key = byName.get(result.releaseName) as ReleaseKey | undefined;
      if (!key) throw new Error(`The indexer listed ${result.releaseName}`);
      const id = ReleaseIdSchema.parse(
        `00000000-0000-4000-8000-${String(index).padStart(12, '0')}`,
      );
      // The stages never see the download link: the gate leaves it out too.
      const rest: Partial<typeof result> = { ...result };
      delete rest.downloadUrl;
      return [
        key,
        {
          ...(rest as Omit<typeof result, 'downloadUrl'>),
          id,
          parsed: animeReleaseParser.parse(result.releaseName),
          createdAt: new Date().toISOString(),
        },
      ];
    }),
  );
  // Stages 1 and 2, as a search judges: the name, then the indexer's categories and details page.
  searchPipeline = new LanguagePipeline({
    stages: [
      new ReleaseNameStage(),
      new IndexerMetadataStage({ provider: () => torznab, minIntervalMs: 0 }),
    ],
    store: memoryStore(),
    threshold: () => threshold,
  });
});

afterAll(async () => {
  await indexer.close();
});

let searchPipeline: LanguagePipeline;

const memoryStore = () => {
  const verdicts = new Map<ReleaseId, LanguageVerdict>();
  return {
    getVerdict: (id: ReleaseId) => verdicts.get(id),
    saveVerdict: (id: ReleaseId, verdict: LanguageVerdict) => {
      verdicts.set(id, verdict);
      return true;
    },
  };
};

const releaseOf = (key: ReleaseKey): LanguageStageRelease => {
  const release = found.get(key);
  if (!release) throw new Error(`The search did not find ${key}`);
  return release;
};

const judgeForSearch = async (key: ReleaseKey) => {
  const release = releaseOf(key);
  const verdict = await searchPipeline.judge(release, {
    title,
    preference,
    indexer: { categories: release.categories, attributes: release.attributes },
  });
  if (!verdict) throw new Error(`Nothing could be said of ${key}`);
  return verdict;
};

/** What ffprobe reads from a test video, with codes as the server's probe gives them. */
const probed = ({ audio = ['eng'], subtitles = [] }: VideoTracks = {}): MediaInfo => {
  const code = (tag: string) => Intl.getCanonicalLocales(tag)[0] as LanguageCode;
  return {
    container: 'matroska',
    durationSeconds: 3,
    video: { codec: 'h264', width: 320, height: 180 },
    audio: audio.map((tag, index) => ({
      index: 1 + index,
      codec: 'aac',
      channels: 1,
      language: code(tag),
    })),
    subtitles: subtitles.map((tag, index) => ({
      index: 1 + audio.length + index,
      codec: 'subrip',
      language: code(tag),
    })),
  };
};

const keys = Object.keys(releases) as ReleaseKey[];

describe('the phase 2 releases, as search judges them', () => {
  it('are all listed for the anime', () => {
    expect([...found.keys()].sort()).toEqual([...keys].sort());
  });

  it.each(keys)('%s', async (key) => {
    const verdict = await judgeForSearch(key);
    const decision = decide(verdict, preference, { threshold, originalLanguage: ja });
    expect(decision).toEqual(releases[key].expected.search);
  });

  it('reads the trap as unsure: its details page disagrees with its Dual-Audio name', async () => {
    const verdict = await judgeForSearch('dualAudioTrap');
    expect(verdict.audioLanguages).toEqual(['ja']);
    expect(verdict.decidingStage).toBe('indexer_metadata');
    expect(verdict.reasons.join('. ')).toMatch(/release_name disagrees/);
  });

  it('reads English-translated as English subtitles from the name and the category', async () => {
    const verdict = await judgeForSearch('subsOnly');
    expect(verdict.subtitleLanguages).toContain('en');
    const reasons = verdict.signals.flatMap((signal) => signal.reasons).join('. ');
    expect(reasons).toMatch(/Anime - English-translated/);
  });
});

describe('the phase 2 files, as stage 5 checks them', () => {
  it.each(keys)('%s', async (key) => {
    const release = releases[key];
    const pipeline = new LanguagePipeline({
      stages: [new DownloadedFileStage({ probe: () => Promise.resolve(probed(release.tracks)) })],
      store: memoryStore(),
      threshold: () => threshold,
    });
    const verdict = await pipeline.judge(releaseOf(key), {
      title,
      preference,
      downloadedFiles: [`/downloads/${release.releaseName}.mkv`],
    });
    if (!verdict) throw new Error(`Stage 5 said nothing of ${key}`);
    expect(verdict.decidingStage).toBe('downloaded_file_check');
    const decision = decide(verdict, preference, { threshold, originalLanguage: ja });
    expect(decision.match).toBe(release.expected.file.match);
    // Sure either way, so a wrong file is blocklisted rather than held.
    expect(decision.action).toBe(release.expected.file.match === 'no_match' ? 'skip' : 'grab');
  });
});

describe('the AI pick', () => {
  let ai: FakeAi;
  beforeAll(async () => {
    ai = await startFakeAi({ port: aiPort });
  });
  afterAll(async () => {
    await ai.close();
  });

  /** The episode's releases as the language gate ranks them: matches, fallbacks, then unsure. */
  const shortlist = async (episode: number): Promise<AiPickCandidate[]> => {
    const rank = { match: 0, fallback: 1, no_match: 2 } as const;
    const judged = await Promise.all(
      keys
        .filter((key) => releases[key].episode === episode)
        .map(async (key) => {
          const release = releaseOf(key);
          const verdict = await judgeForSearch(key);
          const decision = decide(verdict, preference, { threshold, originalLanguage: ja });
          return {
            release,
            verdict,
            order: decision.action === 'hold' ? 3 : rank[decision.match],
          };
        }),
    );
    return judged
      .sort((a, b) => a.order - b.order || (b.release.seeders ?? 0) - (a.release.seeders ?? 0))
      .map(({ release, verdict }) => ({
        release,
        entry: {
          releaseId: release.id,
          score: 50 + Math.log10(release.seeders ?? 1),
          reasons: [],
          verdict,
          meetsRequirements: true,
        },
      }));
  };

  const client = (baseUrl: string) =>
    new HttpAiClient({
      local: { protocol: 'openai', baseUrl, model: 'fake-language-model' },
      fallback: 'none',
      timeoutSeconds: 5,
    });

  it('ranks the dub first, though it has the fewest seeders', async () => {
    const names = (await shortlist(1)).map(({ release }) => release.releaseName);
    expect(names).toEqual([
      releases.dub.releaseName,
      releases.subsOnly.releaseName,
      releases.dualAudioTrap.releaseName,
    ]);
  });

  it('has the fake model pick the dub and say why, from release data only', async () => {
    const candidates = await shortlist(1);
    const decision = await new AiPick({ ai: client(ai.baseUrl) }).pick({
      mediaType: 'anime',
      candidates,
    });
    expect(decision).toMatchObject({
      action: 'grab',
      releaseId: releaseOf('dub').id,
      pickedBy: 'ai',
    });
    expect(decision.action === 'grab' && decision.reason).toMatch(/^English dub confirmed/);
    expect(ai.requests.map(({ task }) => task)).toEqual(['pick']);
    for (const { body } of ai.requests) {
      expect(body).not.toContain(metadataCanary);
      expect(body).toContain(releases.dub.releaseName);
    }
  });

  it('picks the mislabelled release for episode 2, which only stage 5 can catch', async () => {
    const candidates = await shortlist(2);
    expect(candidates[0]?.release.releaseName).toBe(releases.mislabelled.releaseName);
    const decision = await new AiPick({ ai: client(ai.baseUrl) }).pick({
      mediaType: 'anime',
      candidates,
    });
    expect(decision).toMatchObject({ action: 'grab', releaseId: releaseOf('mislabelled').id });
  });

  // Windows takes a few seconds to refuse a connection to a closed port.
  it(
    'with the model switched off, asks or takes the top rule score',
    { timeout: 30_000 },
    async () => {
      const off = await startFakeAi({ port: switchedOffPort });
      await off.close();
      const candidates = await shortlist(3);
      const waits = await new AiPick({
        ai: client(off.baseUrl),
        autoPickClosest: () => false,
      }).pick({ mediaType: 'anime', candidates });
      expect(waits).toMatchObject({ action: 'ask', kind: 'ai_unreachable' });
      const picks = await new AiPick({
        ai: client(off.baseUrl),
        autoPickClosest: () => true,
      }).pick({ mediaType: 'anime', candidates });
      expect(picks).toMatchObject({
        action: 'grab',
        pickedBy: 'rules',
        releaseId: releaseOf('dubWithoutAi').id,
      });
    },
  );
});
