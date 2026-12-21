import type {
  AiRequest,
  IndexerId,
  LanguageStageContext,
  LanguageStageRelease,
  ReleaseId,
  TorrentFile,
} from '@arrhub/contracts';
import { FakeAiClient } from '@arrhub/contracts/fakes';
import { gameReleaseParser } from '@arrhub/parser';
import { describe, expect, it } from 'vitest';
import { AiJudgeStage } from '../ai/ai-stage.js';
import { promptVersion, systemPrompt } from '../ai/prompt.js';
import { gameJudgePrompt, gamePromptVersion, gameSystemPrompt } from './prompt.js';

const at = '2026-12-21T10:00:00.000Z';
const name = 'Saltmarsh.Saga.JPN.MULTi3.NSW-SUXXORS';

const release = {
  id: '0b5c3a52-8d0c-4c4e-9f0e-3c6d3f2b1aff' as ReleaseId,
  parsed: gameReleaseParser.parse(name),
  releaseName: name,
  indexerId: '0b5c3a52-8d0c-4c4e-9f0e-3c6d3f2b1a01' as IndexerId,
  sizeBytes: 6_000_000_000,
  categories: [],
  attributes: {},
  createdAt: at,
} as LanguageStageRelease;

const file = (path: string, index: number): TorrentFile => ({
  path,
  sizeBytes: 3_000_000_000,
  index,
  wanted: true,
});

// The title stands for data from IGDB or TMDB: none of it may reach a model.
const context = (extra: Partial<LanguageStageContext> = {}): LanguageStageContext => ({
  title: { mediaType: 'game', title: 'Zorblax Igdb Title', originalTitle: 'Quuxle', year: 2031 },
  preference: 'english_required',
  signals: [],
  findings: {
    description: 'Languages: Japanese, English, Chinese',
    files: [file('Saltmarsh Saga/game.nsp', 0), file('Saltmarsh Saga/lang/english.pak', 1)],
  },
  ...extra,
});

describe('gameJudgePrompt', () => {
  it('holds the name, what the parser read from it, the files and the description', () => {
    const prompt = gameJudgePrompt(release, context());
    expect(prompt).toContain('Which languages does this game release have?');
    expect(prompt).toContain('The user needs the game in English');
    expect(prompt).toContain(`- ${name}`);
    expect(prompt).toContain('- Platform: Nintendo Switch');
    expect(prompt).toContain('- Regions: japan');
    expect(prompt).toContain('- Language words: MULTi3');
    expect(prompt).toContain('- Group: SUXXORS');
    expect(prompt).toContain('- english.pak (3000000000 bytes)');
    expect(prompt).toContain('Languages: Japanese, English, Chinese');
  });

  it('holds nothing about the game from a metadata provider', () => {
    const prompt = gameJudgePrompt(release, context());
    for (const word of ['Zorblax', 'Igdb', 'Quuxle', '2031']) expect(prompt).not.toContain(word);
  });

  it('says when a release is only an update or DLC, and when files are left out', () => {
    const update = 'Wandering Tide v1.2.0 Update [NSP]';
    const files = Array.from({ length: 45 }, (_, index) => file(`dlc/${String(index)}.nsp`, index));
    const prompt = gameJudgePrompt(
      { ...release, releaseName: update, parsed: gameReleaseParser.parse(update) },
      context({ findings: { files } }),
    );
    expect(prompt).toContain('- An update only, not the game');
    expect(prompt).toContain('The list leaves out 5 more files.');
  });
});

describe('the AI judge on a game release', () => {
  const answer = { audio: ['ja', 'English'], subtitles: [], confidence: 0.85, reason: 'listed' };

  it('asks with the games prompt and says which prompt answered', async () => {
    const requests: AiRequest<unknown>[] = [];
    const ai = new FakeAiClient((request) => (requests.push(request), answer));
    const stage = new AiJudgeStage({ ai, now: () => new Date(at) });
    const result = await stage.evaluate(release, context());
    expect(requests[0]?.system).toBe(gameSystemPrompt);
    expect(requests[0]?.prompt).toBe(gameJudgePrompt(release, context()));
    expect(result?.signal).toMatchObject({
      stage: 'ai_judge',
      audioLanguages: ['ja', 'en'],
      confidence: 0.85,
    });
    expect(result?.signal?.reasons[0]).toContain(gamePromptVersion);
  });

  it('keeps the video prompt for everything else', async () => {
    const requests: AiRequest<unknown>[] = [];
    const ai = new FakeAiClient((request) => (requests.push(request), answer));
    const stage = new AiJudgeStage({ ai, now: () => new Date(at) });
    const film = context({ title: { mediaType: 'film', title: 'A film' } });
    const result = await stage.evaluate(release, film);
    expect(requests[0]?.system).toBe(systemPrompt);
    expect(result?.signal?.reasons[0]).toContain(promptVersion);
  });

  it('versions the games prompt apart from the video prompt', () => {
    expect(gamePromptVersion).not.toBe(promptVersion);
  });
});
