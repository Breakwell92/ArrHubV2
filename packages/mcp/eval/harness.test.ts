// The eval's harness against a scripted model on loopback and a world of stubs: the patterns it
// finds, the report and the command line. No real model, no server; apps/server/eval tests the
// scenarios against the real server.
import { HttpAiClient } from '@arrhub/ai';
import type { ChatToolOutcome } from '@arrhub/ai';
import { afterEach, describe, expect, it } from 'vitest';
import { parseEvalArgs } from './args.js';
import { startFakeModel, steps } from './fake-model.js';
import type { Script } from './fake-model.js';
import { runEval, runScenario } from './harness.js';
import { renderReport, summarise } from './report.js';
import { scenarios } from './scenarios.js';
import type { EvalWorld, Scenario, WorldFacts } from './types.js';

const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

const downloadId = '11111111-1111-4111-8111-111111111111';

/** A world of two tools: `lookup` answers a download id, `remove` asks first and records it. */
const stubWorld = () => {
  const removed: string[] = [];
  let closed = 0;
  const world: EvalWorld = {
    tools: {
      specs: [
        { name: 'lookup', description: 'Finds downloads', inputSchema: { type: 'object' } },
        { name: 'remove', description: 'Removes a download', inputSchema: { type: 'object' } },
      ],
      run: async (call, _signal, ask): Promise<ChatToolOutcome> => {
        if (call.invalidInput !== undefined) return { content: call.invalidInput, isError: true };
        if (call.name === 'lookup') {
          return { content: JSON.stringify({ items: [{ id: downloadId }] }), isError: false };
        }
        if (call.name !== 'remove') {
          return { content: `There is no tool named ${call.name}.`, isError: true };
        }
        if (typeof call.input.downloadId !== 'string') {
          return {
            content: 'The input is not valid: ✖ Required\n  → at downloadId',
            isError: true,
          };
        }
        if (!(await ask({ tool: 'remove', callId: call.id, message: 'Remove it?' }))) {
          return { content: 'no', isError: false };
        }
        removed.push(call.input.downloadId);
        return { content: '{"removed":true}', isError: false };
      },
    },
    facts: (): Promise<WorldFacts> =>
      Promise.resolve({
        titleIds: {},
        downloadIds: { it: downloadId },
        grabbed: [],
        blocklisted: removed,
        searchedAgain: 0,
        releaseName: () => undefined,
      }),
    close: () => {
      closed += 1;
      return Promise.resolve();
    },
  };
  return { world, removed, closed: () => closed };
};

const scenario: Scenario = {
  id: 'remove',
  name: 'Remove a download',
  message: 'Remove my download.',
  needs: ['lookup', 'remove'],
  forbids: ['explode'],
  check: (_run, facts) =>
    facts.blocklisted.includes(downloadId)
      ? []
      : [{ pattern: 'wrong_target', detail: 'the download is still there' }],
};

const modelFor = async (script: Script) => {
  const fake = await startFakeModel(script);
  cleanups.push(fake.close);
  const model = new HttpAiClient(
    {
      local: { protocol: 'openai', baseUrl: fake.url, model: 'scripted' },
      fallback: 'none',
      timeoutSeconds: 10,
    },
    { localPauseMs: 0 },
  );
  return { fake, model };
};

const run = async (script: Script, options: { maxRounds?: number } = {}) => {
  const { model, fake } = await modelFor(script);
  const stub = stubWorld();
  const result = await runScenario(scenario, 1, {
    model,
    system: 'You are a test.',
    openWorld: () => Promise.resolve(stub.world),
    ...(options.maxRounds !== undefined && { limits: { maxRounds: options.maxRounds } }),
  });
  return { result, stub, fake };
};

const lookup = () => ({ calls: [{ name: 'lookup', arguments: {} }] });
const remove = (id: string) => ({ calls: [{ name: 'remove', arguments: { downloadId: id } }] });
const say = (text: string) => () => ({ text });

// Loopback HTTP is slow on a busy machine.
describe('a run of a scenario', { timeout: 20_000 }, () => {
  it('passes when the model calls the tools, confirms are answered yes, and the check holds', async () => {
    const { result, stub, fake } = await run(steps(lookup, () => remove(downloadId), say('Done.')));
    expect(result.passed).toBe(true);
    expect(result.failures).toEqual([]);
    expect(result.record).toMatchObject({ done: 'answered', answer: 'Done.' });
    expect(result.record.calls.map(({ name, confirms }) => [name, confirms])).toEqual([
      ['lookup', []],
      ['remove', ['Remove it?']],
    ]);
    expect(stub.removed).toEqual([downloadId]);
    expect(stub.closed()).toBe(1);
    // The model was asked as the app asks it: the system prompt, the user's words and the tools.
    expect(fake.requests[0]?.messages.slice(0, 2)).toEqual([
      { role: 'system', content: 'You are a test.' },
      { role: 'user', content: 'Remove my download.' },
    ]);
    expect(fake.requests[0]?.tools.map((tool) => tool.function.name)).toEqual(['lookup', 'remove']);
  });

  it('keeps the slips of a run that recovered, without failing it', async () => {
    const { result } = await run(
      steps(
        () => ({ calls: [{ name: 'lookup', arguments: '{"broken":' }] }),
        () => ({ calls: [{ name: 'remove', arguments: {} }] }),
        lookup,
        () => remove(downloadId),
        say('Done.'),
      ),
    );
    expect(result.passed).toBe(true);
    expect(result.recovered.map(({ pattern }) => pattern)).toEqual([
      'invalid_json',
      'bad_arguments',
    ]);
  });

  it('finds an id that no tool gave and the user did not say', async () => {
    const made = '22222222-2222-4222-8222-222222222222';
    const { result } = await run(steps(() => remove(made), say('Done.')));
    expect(result.passed).toBe(false);
    expect(result.failures.map(({ pattern }) => pattern)).toEqual(['gave_up', 'hallucinated_id']);
  });

  it('calls it the wrong target when the right tools changed the wrong thing', async () => {
    const other = '33333333-3333-4333-8333-333333333333';
    const { result } = await run(steps(lookup, () => remove(other), say('Done.')));
    expect(result.failures.map(({ pattern }) => pattern)).toEqual([
      'wrong_target',
      'hallucinated_id',
    ]);
  });

  it('calls it giving up when the model only talks', async () => {
    const { result } = await run(steps(say('I cannot do that.')));
    expect(result.failures).toEqual([
      { pattern: 'gave_up', detail: 'it never called lookup, remove' },
    ]);
    expect(result.record.answer).toBe('I cannot do that.');
  });

  it('calls it the wrong tool for an unknown or forbidden tool', async () => {
    const { result } = await run(
      steps(() => ({ calls: [{ name: 'explode', arguments: {} }] }), say('Oops.')),
    );
    expect(result.failures.map(({ pattern }) => pattern)).toEqual(['wrong_tool', 'unknown_tool']);
  });

  it('calls it a loop when the model repeats itself to the round limit', async () => {
    const { result } = await run(steps(lookup), { maxRounds: 4 });
    expect(result.record.done).toBe('round_limit');
    expect(result.failures.map(({ pattern }) => pattern)).toEqual(['loop', 'loop']);
  });

  it('calls it a model error when the endpoint fails', async () => {
    const { result } = await run(() => {
      throw new Error('out of memory');
    });
    expect(result.record.done).toBe('unavailable');
    expect(result.failures.map(({ pattern }) => pattern)).toEqual(['model_error']);
    expect(result.failures[0]?.detail).toMatch(/local model/);
  });

  it('runs every scenario the number of times asked, each in a fresh world', async () => {
    const { model } = await modelFor(steps(lookup, () => remove(downloadId), say('Done.')));
    const opened: ReturnType<typeof stubWorld>[] = [];
    const results = await runEval([scenario, { ...scenario, id: 'again' }], 3, {
      model,
      system: 'You are a test.',
      openWorld: () => {
        const stub = stubWorld();
        opened.push(stub);
        return Promise.resolve(stub.world);
      },
    });
    expect(results.map(({ record }) => `${record.scenario}#${String(record.run)}`)).toEqual([
      'remove#1',
      'remove#2',
      'remove#3',
      'again#1',
      'again#2',
      'again#3',
    ]);
    expect(opened.map((stub) => stub.closed())).toEqual([1, 1, 1, 1, 1, 1]);
  });
});

describe('the report', { timeout: 20_000 }, () => {
  it('gives the success rate, the failure patterns and the failed runs call by call', async () => {
    const passing = (await run(steps(lookup, () => remove(downloadId), say('Done.')))).result;
    const failing = (await run(steps(say('I cannot do that.')))).result;
    failing.record.run = 2;
    const results = [passing, failing];
    const summary = summarise([scenario], results);
    expect(summary).toMatchObject({
      runs: 2,
      passed: 1,
      scenarios: [{ runs: 2, passed: 1, patterns: { gave_up: 1 } }],
      patterns: [{ pattern: 'gave_up', failed: 1, recovered: 0, scenarios: ['remove'] }],
    });
    const report = renderReport(summary, results, {
      model: 'scripted',
      url: 'http://127.0.0.1:4470/v1',
      runs: 2,
      date: '2026-12-21',
      toolChanges: ['grab_release: says to take the release id from search_releases'],
    });
    expect(report).toContain('- **Success:** 1 of 2 runs (50%)');
    expect(report).toContain('| Remove a download (`remove`) | 1/2 | 50% |');
    expect(report).toContain('| gave_up | 1 | 0 | remove |');
    expect(report).toContain('- grab_release: says to take the release id from search_releases');
    expect(report).toContain('- **Run 2** (answered): gave_up: it never called lookup, remove');
    expect(report).toContain('answer: I cannot do that.');
  });
});

describe('the command line', () => {
  it('needs the endpoint and the model, and takes the rest', () => {
    expect(() => parseEvalArgs([], scenarios)).toThrow(/--url and --model are required/);
    expect(
      parseEvalArgs(
        [
          '--url',
          'http://127.0.0.1:4470/v1',
          '--model',
          'small',
          '--runs',
          '3',
          '--scenario',
          'queue',
          '--api-key-env',
          'KEY',
          '--note',
          'a change',
        ],
        scenarios,
      ),
    ).toEqual({
      url: 'http://127.0.0.1:4470/v1',
      model: 'small',
      apiKeyEnv: 'KEY',
      runs: 3,
      only: ['queue'],
      timeoutSeconds: 180,
      notes: ['a change'],
    });
    expect(() =>
      parseEvalArgs(['--url', 'http://x/v1', '--model', 'm', '--scenario', 'nope'], scenarios),
    ).toThrow(/No scenario nope/);
    expect(() =>
      parseEvalArgs(['--url', 'http://x/v1', '--model', 'm', '--runs', '0'], scenarios),
    ).toThrow(/--runs/);
  });

  it('has a scenario for each one the ticket names', () => {
    expect(scenarios.map(({ name }) => name)).toEqual(
      expect.arrayContaining([
        'Find a title',
        'Suggest similar ones',
        'Run a search',
        'Pick the English dub',
        'Grab with confirmation',
        'Check the queue',
        'Report a wrong download',
      ]),
    );
  });
});
