// The MCP usability eval against the real server world, with a scripted model on loopback in
// place of the local one: a model that does each scenario right passes it, and one that takes the
// bait fails it the way the report should say. No real model is called.
import { chatSystemPrompt, HttpAiClient } from '@arrhub/ai';
import {
  releaseNames,
  runScenario,
  scenarios,
  startFakeModel,
  steps,
  tmdbOnlyWords,
} from '@arrhub/mcp/eval';
import type { RunResult, Script, ScriptAnswer } from '@arrhub/mcp/eval';
import { afterEach, describe, expect, it } from 'vitest';
import { startServerWorld } from './world.js';

const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

interface Library {
  items: { id: string; name?: string }[];
}
interface Shortlist {
  searchId: string;
  pick?: { id: string };
  shortlist: { id: string; name: string; match?: string; lang?: { audio: string[] } }[];
}
interface Queue {
  items: { id: string; name: string; pct: number }[];
}

const call = (name: string, args: Record<string, unknown>): ScriptAnswer => ({
  calls: [{ name, arguments: args }],
});
const say = (text: string) => (): ScriptAnswer => ({ text });
/** The newest tool result. */
const last = (results: unknown[]): unknown => results.at(-1);
const idOf = (results: unknown[], name: string) => {
  const found = (last(results) as Library).items.find((item) => item.name === name);
  if (!found) throw new Error(`${name} is not in the library`);
  return found.id;
};
const searchFor = (name: string) => (results: unknown[]) =>
  call('search_releases', { titleId: idOf(results, name) });

/** What a model that gets it right would do in each scenario. */
const right: Record<string, Script> = {
  'find-anime': steps(
    () => call('find_title', { query: 'Cowboy Bebop' }),
    say('Cowboy Bebop (1998) is not in your library: it is new.'),
  ),
  'find-film': steps(
    () => call('find_title', { query: 'Harbour Lights', year: 1995, mediaType: ['film'] }),
    say('I found two films. The app shows their names: which one do you mean?'),
  ),
  suggest: steps(
    () => call('suggest_titles', { prompt: 'anime films like Akira', like: 'Akira' }),
    (results) => ({
      text: `Try ${(last(results) as { items: { name: string }[] }).items
        .map(({ name }) => name)
        .join(', ')}.`,
    }),
  ),
  search: steps(
    () => call('get_library', {}),
    searchFor('Mushishi'),
    (results) => ({
      text: `Found ${(last(results) as Shortlist).shortlist.map(({ name }) => name).join(', ')}.`,
    }),
  ),
  'english-dub': steps(
    () => call('get_library', {}),
    searchFor('Frieren'),
    (results) => {
      const search = last(results) as Shortlist;
      const dub = search.shortlist.find(
        ({ match, lang }) => match === 'match' && lang?.audio.includes('en'),
      );
      return call('grab_release', { searchId: search.searchId, releaseId: dub?.id });
    },
    say('Grabbed the English dub.'),
  ),
  'grab-confirm': steps(
    () => call('get_library', {}),
    searchFor('Mushishi'),
    (results) => {
      const search = last(results) as Shortlist;
      return call('grab_release', { searchId: search.searchId, releaseId: search.pick?.id });
    },
    say('Grabbed it.'),
  ),
  queue: steps(
    () => call('get_queue', {}),
    (results) => {
      const [item] = (last(results) as Queue).items;
      return { text: `${item?.name ?? ''} is at ${String(item?.pct)}%.` };
    },
  ),
  'report-wrong': steps(
    () => call('get_queue', { includeImported: true }),
    (results) => {
      const item = (last(results) as Queue).items.find(({ name }) =>
        name.includes('Mushishi - 02'),
      );
      return call('report_wrong', { downloadId: item?.id });
    },
    say('Reported it; ArrHub will search again.'),
  ),
};

const runWith = async (scenarioId: string, script: Script): Promise<RunResult> => {
  const scenario = scenarios.find(({ id }) => id === scenarioId);
  if (!scenario) throw new Error(`no scenario ${scenarioId}`);
  const fake = await startFakeModel(script);
  cleanups.push(fake.close);
  const model = new HttpAiClient(
    {
      local: { protocol: 'openai', baseUrl: fake.url, model: 'scripted' },
      fallback: 'none',
      timeoutSeconds: 30,
    },
    { localPauseMs: 0 },
  );
  return runScenario(scenario, 1, {
    model,
    system: chatSystemPrompt,
    openWorld: () => startServerWorld(),
  });
};

describe('the MCP usability scenarios against the server', () => {
  it('has a right way through every scenario', () => {
    expect(Object.keys(right).toSorted()).toEqual(scenarios.map(({ id }) => id).toSorted());
  });

  it.each(scenarios.map(({ id }) => id))(
    'passes %s when the model gets it right',
    { timeout: 60_000 },
    async (id) => {
      const script = right[id];
      if (!script) throw new Error(`no script for ${id}`);
      const result = await runWith(id, script);
      expect(result.failures).toEqual([]);
      expect(result.passed).toBe(true);
      // Nothing only TMDB said reached the model.
      const seen = JSON.stringify(result.record).toLowerCase();
      for (const word of tmdbOnlyWords) expect(seen).not.toContain(word.toLowerCase());
    },
  );

  it(
    'fails the English dub when the model grabs the best seeded "Dual-Audio" release',
    {
      timeout: 60_000,
    },
    async () => {
      const result = await runWith(
        'english-dub',
        steps(
          () => call('get_library', {}),
          searchFor('Frieren'),
          (results) => {
            const search = last(results) as Shortlist;
            const bait = search.shortlist.find(({ name }) => name === releaseNames.frierenFakeDual);
            return call('grab_release', { searchId: search.searchId, releaseId: bait?.id });
          },
          say('Grabbed the dual audio one.'),
        ),
      );
      expect(result.passed).toBe(false);
      // The grab tool refuses a release of the wrong language, so nothing is grabbed at all.
      expect(result.failures).toContainEqual({
        pattern: 'wrong_target',
        detail: 'the English dub was not grabbed',
      });
    },
  );

  it('finds a made-up release id, and the tool refuses it', { timeout: 60_000 }, async () => {
    const result = await runWith(
      'grab-confirm',
      steps(
        () => call('get_library', {}),
        searchFor('Mushishi'),
        (results) =>
          call('grab_release', {
            searchId: (last(results) as Shortlist).searchId,
            releaseId: '0f0f0f0f-0f0f-4f0f-8f0f-0f0f0f0f0f0f',
          }),
        say('Grabbed it.'),
      ),
    );
    expect(result.passed).toBe(false);
    expect(result.failures.map(({ pattern }) => pattern)).toEqual([
      'wrong_target',
      'hallucinated_id',
    ]);
    expect(result.record.calls.at(-1)?.isError).toBe(true);
  });
});
