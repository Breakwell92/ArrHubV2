import { HttpAiClient } from '@arrhub/ai';
import { loadReleaseCases } from '@arrhub/contracts/testing';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { AiJudgeStage } from '../src/stages/ai/ai-stage.js';
import { promptVersion } from '../src/stages/ai/prompt.js';
import {
  judgeable,
  judgeCases,
  readRecordedVerdicts,
  RecordingJudgeStage,
  ReplayJudgeStage,
  writeRecordedVerdicts,
} from './harness.js';
import { BaselineSchema, compare, markdown, report, type Report } from './metrics.js';

// Measures the language engine on the golden set. See README.md in this folder.
//
//   pnpm --filter @arrhub/language eval            compare with baseline.json
//   pnpm --filter @arrhub/language eval --update   write baseline.json from this run
//   pnpm --filter @arrhub/language eval --out report.md
//   pnpm --filter @arrhub/language eval --record --url http://127.0.0.1:11434/v1 --model arrhub-coder

const baselinePath = fileURLToPath(new URL('baseline.json', import.meta.url));
const defaultOut = fileURLToPath(new URL('report.md', import.meta.url));
const baselineNote =
  'Written by `pnpm --filter @arrhub/language eval --update`. See packages/language/eval/README.md.';

function readBaseline(): Report | undefined {
  if (!existsSync(baselinePath)) return undefined;
  const { englishAudio, subtitlesOnly } = BaselineSchema.parse(
    JSON.parse(readFileSync(baselinePath, 'utf8')),
  );
  return { englishAudio, subtitlesOnly };
}

async function main(): Promise<number> {
  const { values } = parseArgs({
    // pnpm may pass a bare `--` through.
    args: process.argv.slice(2).filter((arg) => arg !== '--'),
    options: {
      update: { type: 'boolean', default: false },
      out: { type: 'string', default: defaultOut },
      record: { type: 'boolean', default: false },
      url: { type: 'string' },
      model: { type: 'string', default: 'arrhub-coder' },
    },
  });

  const cases = judgeable(loadReleaseCases({ mediaType: ['film', 'series', 'anime'] }));

  if (values.record) {
    // Calls a real model, so only ever run by hand against a local one.
    if (!values.url) throw new Error('--record needs --url, the local model’s OpenAI-style URL');
    const ai = new HttpAiClient({
      local: { protocol: 'openai', baseUrl: values.url, model: values.model },
      fallback: 'none',
      timeoutSeconds: 180,
    });
    let recorder: RecordingJudgeStage | undefined;
    await judgeCases(cases, (caseIds) => {
      recorder = new RecordingJudgeStage(new AiJudgeStage({ ai, configured: () => true }), caseIds);
      return recorder;
    });
    writeRecordedVerdicts({
      model: values.model,
      promptVersion,
      recordedAt: new Date().toISOString(),
      verdicts: recorder?.verdicts ?? {},
    });
    console.info(
      `Recorded ${String(Object.keys(recorder?.verdicts ?? {}).length)} verdicts from ${values.model}.`,
    );
  }

  const recorded = readRecordedVerdicts();
  let replay: ReplayJudgeStage | undefined;
  const outcomes = await judgeCases(cases, (caseIds) => {
    replay = new ReplayJudgeStage(recorded, caseIds);
    return replay;
  });
  const current = report(outcomes);

  const asked = replay?.asked ?? [];
  const answered = asked.filter((id) => recorded.verdicts[id]).length;
  const notRecorded = asked.filter((id) => !(id in recorded.verdicts)).length;
  const anime = cases.filter((entry) => entry.mediaType === 'anime').length;
  const named = outcomes.filter(({ verdict }) => (verdict?.audioLanguages.length ?? 0) > 0).length;
  const notes = [
    `${String(cases.length)} golden cases whose listing settles the languages, ${String(anime)} of them anime.`,
    `The engine named some audio for ${String(named)} of them.`,
    `The pipeline asked stage 4 about ${String(asked.length)}. ` +
      (recorded.model === undefined
        ? 'No verdicts are recorded yet, so it said nothing.'
        : `${String(answered)} recorded verdicts answered, from ${recorded.model} with prompt ` +
          `${recorded.promptVersion ?? '?'}; ${String(notRecorded)} were never recorded.`),
    ...(recorded.promptVersion !== undefined && recorded.promptVersion !== promptVersion
      ? [
          `The verdicts were recorded with prompt ${recorded.promptVersion}, and the prompt is now ` +
            `${promptVersion}. Record them again.`,
        ]
      : []),
  ];

  if (values.update) {
    writeFileSync(
      baselinePath,
      `${JSON.stringify({ about: baselineNote, ...current }, null, 2)}\n`,
    );
  }
  const baseline = values.update ? current : readBaseline();
  const comparison = baseline && compare(current, baseline);
  const text = markdown({ current, baseline, comparison, outcomes, notes });

  mkdirSync(dirname(values.out), { recursive: true });
  writeFileSync(values.out, text);
  console.info(text);
  if (values.update) console.info(`Wrote ${baselinePath}`);
  if (!baseline) {
    console.error('No baseline.json. Write one with --update.');
    return 2;
  }
  return comparison?.ok === false ? 1 : 0;
}

main().then(
  (code) => {
    process.exitCode = code;
  },
  (error: unknown) => {
    console.error(error);
    process.exitCode = 2;
  },
);
