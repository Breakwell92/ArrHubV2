import { runChatTurn } from '@arrhub/ai';
import type { ChatLimits, ChatMessage, ChatModel } from '@arrhub/ai';
import { tmdbOnlyWords } from './fixtures.js';
import type {
  CallRecord,
  EvalWorld,
  Finding,
  RunRecord,
  RunResult,
  Scenario,
  WorldFacts,
} from './types.js';

/*
 * Runs one scenario once: a fresh world, the user's message, and the chat loop the AI panel uses
 * (`runChatTurn`), with the MCP tools run in process as the chat runs them. Every request to
 * confirm is answered yes. Then the scenario checks the calls and the world, and the run's slips
 * are sorted into failure patterns.
 */

export interface RunOptions {
  model: ChatModel;
  /** The chat's system prompt (`chatSystemPrompt`), so the model is asked as the app asks it. */
  system: string;
  openWorld: () => Promise<EvalWorld>;
  limits?: Partial<ChatLimits>;
  /** Gives up on a run after this long. */
  runTimeoutMs?: number;
}

/** Input fields that name something by id. The model must have read each one somewhere. */
const idKeys = new Set([
  'titleId',
  'seasonId',
  'episodeId',
  'searchId',
  'releaseId',
  'downloadId',
  'candidate',
  'tmdb',
  'tvdb',
  'imdb',
  'anilist',
]);

const idsIn = (input: unknown, found: string[] = []): string[] => {
  if (typeof input !== 'object' || input === null) return found;
  for (const [key, value] of Object.entries(input)) {
    if (idKeys.has(key) && (typeof value === 'string' || typeof value === 'number')) {
      found.push(String(value));
    } else if (typeof value === 'object') {
      idsIn(value, found);
    }
  }
  return found;
};

/** Slips any run can make, read from its calls: each is a finding, whether or not it recovered. */
export const slipsOf = (scenario: Scenario, record: RunRecord): Finding[] => {
  const findings: Finding[] = [];
  let seen = scenario.message;
  const repeats = new Map<string, number>();
  for (const call of record.calls) {
    if (call.invalidInput !== undefined) {
      findings.push({ pattern: 'invalid_json', detail: `${call.name}: ${call.invalidInput}` });
    } else if (/^There is no tool named /.test(call.result)) {
      findings.push({ pattern: 'unknown_tool', detail: call.name });
    } else if (/^The input is not valid/.test(call.result)) {
      findings.push({
        pattern: 'bad_arguments',
        detail: `${call.name}(${JSON.stringify(call.input)}): ${firstLine(call.result)}`,
      });
    }
    for (const id of idsIn(call.input)) {
      if (!seen.includes(id)) {
        findings.push({ pattern: 'hallucinated_id', detail: `${call.name} got ${id}` });
      }
    }
    const key = `${call.name} ${JSON.stringify(call.input)}`;
    const times = (repeats.get(key) ?? 0) + 1;
    repeats.set(key, times);
    if (times === 3) findings.push({ pattern: 'loop', detail: `${call.name} three times alike` });
    seen += `\n${call.result}`;
  }
  if (record.done === 'round_limit') {
    findings.push({ pattern: 'loop', detail: 'it hit the round limit' });
  }
  return findings;
};

const firstLine = (text: string) => text.split('\n').slice(0, 2).join(' ').slice(0, 200);

/** What failed the run: the scenario's check, missing or forbidden tools, and the model itself. */
export const judgeRun = (scenario: Scenario, record: RunRecord, facts: WorldFacts): RunResult => {
  const slips = slipsOf(scenario, record);
  const failures: Finding[] = [];
  if (record.done === 'unavailable' || record.done === 'failed' || record.done === 'crashed') {
    failures.push({ pattern: 'model_error', detail: record.error ?? record.done });
  }
  const called = new Set(record.calls.map(({ name }) => name));
  for (const tool of scenario.forbids ?? []) {
    if (called.has(tool)) failures.push({ pattern: 'wrong_tool', detail: `it called ${tool}` });
  }
  const missing = scenario.needs.filter((tool) => !called.has(tool));
  if (missing.length > 0 && failures.length === 0) {
    const loops = slips.filter(({ pattern }) => pattern === 'loop');
    // Having called other tools and none it needed, it chose wrong; otherwise it stopped short.
    const strayed =
      record.calls.length > 0 && !record.calls.some(({ name }) => scenario.needs.includes(name));
    failures.push(
      ...(loops.length > 0
        ? loops
        : [
            {
              pattern: strayed ? ('wrong_tool' as const) : ('gave_up' as const),
              detail: `it never called ${missing.join(', ')}`,
            },
          ]),
    );
  }
  if (failures.length === 0) failures.push(...scenario.check(record, facts));
  // Requests to confirm count too: they go to the client, which may be the model's host.
  const seenByModel = [
    record.answer,
    ...record.calls.flatMap(({ result, confirms }) => [result, ...confirms]),
  ].join('\n');
  const leaked = tmdbOnlyWords.filter((word) =>
    seenByModel.toLowerCase().includes(word.toLowerCase()),
  );
  if (leaked.length > 0) {
    failures.push({ pattern: 'tmdb_leak', detail: `the model saw ${leaked.join(', ')}` });
  }
  if (failures.length > 0 && !failures.some(({ pattern }) => pattern === 'model_error')) {
    // A failed run's own slips explain it best: a hallucinated id or bad JSON on the way.
    const explaining = slips.filter(
      (slip) => !failures.some((failure) => failure.pattern === slip.pattern),
    );
    return { record, passed: false, failures: [...failures, ...explaining], recovered: [] };
  }
  return {
    record,
    passed: failures.length === 0,
    failures,
    recovered: failures.length === 0 ? slips : [],
  };
};

const answerOf = (messages: readonly ChatMessage[]) =>
  messages
    .flatMap((message) =>
      message.role === 'assistant' && message.text !== '' ? [message.text] : [],
    )
    .join('\n')
    .trim();

/** Runs a scenario once and judges it. The world is closed after, whatever happened. */
export const runScenario = async (
  scenario: Scenario,
  run: number,
  { model, system, openWorld, limits, runTimeoutMs = 10 * 60_000 }: RunOptions,
): Promise<RunResult> => {
  const world = await openWorld();
  const started = Date.now();
  const calls: CallRecord[] = [];
  const messages: ChatMessage[] = [];
  const signal = AbortSignal.timeout(runTimeoutMs);
  let done: RunRecord['done'] = 'crashed';
  let error: string | undefined;
  try {
    done = await runChatTurn({
      model,
      system,
      messages,
      userText: scenario.message,
      tools: world.tools.specs,
      runTool: async (call, toolSignal) => {
        const confirms: string[] = [];
        const outcome = await world.tools.run(call, toolSignal, ({ message }) => {
          confirms.push(message);
          return Promise.resolve(true);
        });
        calls.push({
          id: call.id,
          name: call.name,
          input: call.input,
          ...(call.invalidInput !== undefined && { invalidInput: call.invalidInput }),
          result: outcome.content,
          isError: outcome.isError,
          confirms,
        });
        return outcome;
      },
      emit: (event) => {
        if (event.type === 'unavailable') error = event.reason;
        if (event.type === 'error') error = event.message;
      },
      signal,
      ...(limits && { limits }),
    });
    if (done === 'stopped') error = 'the run took too long';
  } catch (thrown) {
    error = thrown instanceof Error ? thrown.message : String(thrown);
  }
  const record: RunRecord = {
    scenario: scenario.id,
    run,
    calls,
    answer: answerOf(messages),
    done,
    ...(error !== undefined && { error }),
    ms: Date.now() - started,
  };
  try {
    return judgeRun(scenario, record, await world.facts());
  } finally {
    await world.close();
  }
};

export interface EvalProgress {
  scenario: Scenario;
  result: RunResult;
}

/** Runs every scenario `runs` times, one run at a time, as a local model serves one at a time. */
export const runEval = async (
  scenarios: readonly Scenario[],
  runs: number,
  options: RunOptions & { onRun?: (progress: EvalProgress) => void },
): Promise<RunResult[]> => {
  const results: RunResult[] = [];
  for (const scenario of scenarios) {
    for (let run = 1; run <= runs; run += 1) {
      const result = await runScenario(scenario, run, options);
      results.push(result);
      options.onRun?.({ scenario, result });
    }
  }
  return results;
};
