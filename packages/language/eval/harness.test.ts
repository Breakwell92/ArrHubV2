import type { LanguageCode, LanguageStage } from '@arrhub/contracts';
import { FakeAiClient } from '@arrhub/contracts/fakes';
import { loadReleaseCases } from '@arrhub/contracts/testing';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { AiJudgeStage } from '../src/stages/ai/ai-stage.js';
import {
  judgeable,
  judgeCases,
  readRecordedVerdicts,
  RecordingJudgeStage,
  ReplayJudgeStage,
  writeRecordedVerdicts,
  type RecordedVerdicts,
} from './harness.js';

const cases = judgeable(loadReleaseCases({ mediaType: ['film', 'series', 'anime'] }));
const stagesOf = (verdict: { signals: { stage: LanguageStage }[] } | undefined) =>
  new Set(verdict?.signals.map((signal) => signal.stage));

describe('judgeCases', () => {
  it('runs stages 1 to 3 on the golden listings, and no judge without one', async () => {
    const outcomes = await judgeCases(cases);
    expect(outcomes).toHaveLength(cases.length);
    const used = new Set(outcomes.flatMap(({ verdict }) => [...stagesOf(verdict)]));
    expect(used).toEqual(new Set(['release_name', 'indexer_metadata', 'file_list']));
  });

  it('replays a recorded verdict for the cases the pipeline asks the judge about', async () => {
    let replay: ReplayJudgeStage | undefined;
    const empty: RecordedVerdicts = { verdicts: {} };
    await judgeCases(cases, (ids) => (replay = new ReplayJudgeStage(empty, ids)));
    const asked = replay?.asked ?? [];
    expect(asked.length).toBeGreaterThan(0);
    expect(asked.length).toBeLessThan(cases.length);

    const [first] = asked;
    const sure = cases.find((entry) => !asked.includes(entry.id));
    if (first === undefined || !sure) throw new Error('expected asked and unasked cases');
    const verdict = {
      audioLanguages: ['de' as LanguageCode],
      subtitleLanguages: [],
      confidence: 0.9,
      reasons: ['recorded'],
    };
    const recorded: RecordedVerdicts = {
      model: 'm',
      promptVersion: 'p',
      verdicts: { [first]: verdict, [sure.id]: verdict },
    };
    const outcomes = await judgeCases(cases, (ids) => new ReplayJudgeStage(recorded, ids));
    const judged = outcomes.filter(({ verdict }) => stagesOf(verdict).has('ai_judge'));
    expect(judged.map(({ entry }) => entry.id)).toEqual([first]);
    expect(judged[0]?.verdict?.audioLanguages).toContain('de');
  });

  it('records what a judge says, and null when it says nothing', async () => {
    const subset = cases.slice(0, 60);
    let answers = 0;
    const ai = new FakeAiClient(() => {
      answers += 1;
      return answers % 2 === 1
        ? { audio: ['English'], subtitles: [], confidence: 0.7, reason: 'a dub' }
        : { audio: [], subtitles: [], confidence: 0.1, reason: 'no idea' };
    });
    let recorder: RecordingJudgeStage | undefined;
    await judgeCases(
      subset,
      (ids) => (recorder = new RecordingJudgeStage(new AiJudgeStage({ ai }), ids)),
    );
    const verdicts = Object.values(recorder?.verdicts ?? {});
    expect(verdicts.length).toBe(answers);
    expect(verdicts).toContainEqual(null);
    expect(verdicts).toContainEqual(
      expect.objectContaining({ audioLanguages: ['en'], confidence: 0.7 }),
    );

    // And a run that replays them gives the same verdicts.
    const directory = mkdtempSync(join(tmpdir(), 'arrhub-eval-'));
    try {
      const path = join(directory, 'recorded.json');
      writeRecordedVerdicts({ model: 'm', verdicts: recorder?.verdicts ?? {} }, path);
      const replayed = readRecordedVerdicts(path);
      expect(replayed.verdicts).toEqual(recorder?.verdicts);
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });
});

describe('recorded-verdicts.json', () => {
  it('is valid, and keyed by golden case ids', () => {
    const recorded = readRecordedVerdicts();
    const ids = new Set(cases.map((entry) => entry.id));
    expect(Object.keys(recorded.verdicts).filter((id) => !ids.has(id))).toEqual([]);
  });
});
