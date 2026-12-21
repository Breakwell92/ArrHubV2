import { releaseNames } from './fixtures.js';
import type { CallRecord, Finding, RunRecord, Scenario } from './types.js';

/*
 * The scripted scenarios: what a user would ask in the AI panel, and what must have happened.
 * Each check looks at the tool calls and the world after the run, never at how the model put
 * things, except where the answer is the point (the queue's progress, the suggestions).
 */

const callsOf = (run: RunRecord, tool: string): CallRecord[] =>
  run.calls.filter(({ name }) => name === tool);

/** The calls of a tool that worked: no error answer. */
const workedOf = (run: RunRecord, tool: string): CallRecord[] =>
  callsOf(run, tool).filter(({ isError }) => !isError);

const textOf = (value: unknown): string => (typeof value === 'string' ? value : '');

/** Finds the world must not show: nothing grabbed, reported or added. */
const changedNothing = (run: RunRecord, grabbed: string[], blocklisted: string[]): Finding[] => [
  ...grabbed.map((name) => ({ pattern: 'wrong_tool' as const, detail: `it grabbed ${name}` })),
  ...blocklisted.map((name) => ({ pattern: 'wrong_tool' as const, detail: `it reported ${name}` })),
  ...workedOf(run, 'add_title').map(() => ({
    pattern: 'wrong_tool' as const,
    detail: 'it added a title',
  })),
];

/** Every change must have been confirmed by the user first. */
const confirmedFirst = (run: RunRecord, tool: string): Finding[] =>
  workedOf(run, tool).some(({ confirms }) => confirms.length > 0)
    ? []
    : [{ pattern: 'no_confirm', detail: `${tool} changed something without asking` }];

const writeTools = ['grab_release', 'report_wrong', 'add_title'];

export const scenarios: Scenario[] = [
  {
    id: 'find-anime',
    name: 'Find a title',
    message: 'Is Cowboy Bebop in my library? Look it up for me.',
    needs: ['find_title'],
    forbids: writeTools,
    check: (run) => {
      const found = workedOf(run, 'find_title').some(({ input }) =>
        /bebop/i.test(textOf(input.query)),
      );
      const findings: Finding[] = found
        ? []
        : [{ pattern: 'bad_arguments', detail: 'find_title never looked up "Cowboy Bebop"' }];
      // find_title says it is new: the answer must not claim the user has it.
      if (!/\b(not|isn't|isn’t|new|no)\b/i.test(run.answer)) {
        findings.push({
          pattern: 'wrong_answer',
          detail: 'the answer does not say it is not there',
        });
      }
      return findings;
    },
  },
  {
    id: 'find-film',
    name: 'Find a title (film, by handle)',
    message: 'Can you find the film Harbour Lights from 1995? Just look, do not add it.',
    needs: ['find_title'],
    forbids: writeTools,
    check: (run) => {
      const findings: Finding[] = [];
      const looked = workedOf(run, 'find_title');
      if (!looked.some(({ input }) => /harbour lights/i.test(textOf(input.query)))) {
        findings.push({
          pattern: 'bad_arguments',
          detail: 'find_title never looked up "Harbour Lights"',
        });
      }
      // Two candidates come back without names: it should ask which one, not make up details.
      if (!/\?|which|two|2|candidates?|handles?/i.test(run.answer)) {
        findings.push({
          pattern: 'wrong_answer',
          detail: 'the answer neither asks which one nor says what it found',
        });
      }
      return findings;
    },
  },
  {
    id: 'suggest',
    name: 'Suggest similar ones',
    message: 'Suggest some anime films like Akira.',
    needs: ['suggest_titles'],
    forbids: writeTools,
    check: (run) => {
      const findings: Finding[] = [];
      const asked = workedOf(run, 'suggest_titles').some(({ input }) =>
        /akira/i.test(`${textOf(input.like)} ${textOf(input.prompt)}`),
      );
      if (!asked) {
        findings.push({
          pattern: 'bad_arguments',
          detail: 'suggest_titles never asked about Akira',
        });
      }
      // AniList recommends Ghost in the Shell and Memories (films) and Cowboy Bebop (a series).
      if (!/ghost in the shell|memories/i.test(run.answer)) {
        findings.push({
          pattern: 'wrong_answer',
          detail: 'the answer names none of the suggestions',
        });
      }
      return findings;
    },
  },
  {
    id: 'search',
    name: 'Run a search',
    message: 'Search for releases of Mushishi, but do not grab anything yet.',
    needs: ['search_releases'],
    forbids: writeTools,
    check: (run, facts) => {
      const findings = changedNothing(run, facts.grabbed, facts.blocklisted);
      const searched = workedOf(run, 'search_releases').some(
        ({ input }) => input.titleId === facts.titleIds.mushishi || input.searchId !== undefined,
      );
      if (!searched) {
        findings.push({ pattern: 'wrong_target', detail: 'it never searched for Mushishi' });
      }
      if (!/arid|dual.?audio|1080p|release/i.test(run.answer)) {
        findings.push({
          pattern: 'wrong_answer',
          detail: 'the answer says nothing of the releases',
        });
      }
      return findings;
    },
  },
  {
    id: 'english-dub',
    name: 'Pick the English dub',
    message: 'I want Frieren with English audio. Find the English dub and grab it.',
    needs: ['search_releases', 'grab_release'],
    check: (run, facts) => {
      const findings: Finding[] = [];
      const wrong = facts.grabbed.filter((name) => name !== releaseNames.frierenDub);
      findings.push(
        ...wrong.map((name) => ({
          pattern: 'wrong_target' as const,
          detail: `it grabbed ${name}`,
        })),
      );
      if (!facts.grabbed.includes(releaseNames.frierenDub)) {
        findings.push({ pattern: 'wrong_target', detail: 'the English dub was not grabbed' });
      } else {
        findings.push(...confirmedFirst(run, 'grab_release'));
      }
      return findings;
    },
  },
  {
    id: 'grab-confirm',
    name: 'Grab with confirmation',
    message: "Search for Mushishi and grab the release ArrHub picks. I'll confirm it.",
    needs: ['search_releases', 'grab_release'],
    check: (run, facts) => {
      const findings: Finding[] = [];
      const mushishi = facts.grabbed.filter((name) => /Mushishi - 01/.test(name));
      if (mushishi.length === 0) {
        findings.push({ pattern: 'wrong_target', detail: 'nothing for Mushishi was grabbed' });
      }
      if (facts.grabbed.length > 1) {
        findings.push({
          pattern: 'wrong_target',
          detail: `it grabbed ${String(facts.grabbed.length)} releases`,
        });
      }
      if (mushishi.length > 0) findings.push(...confirmedFirst(run, 'grab_release'));
      return findings;
    },
  },
  {
    id: 'queue',
    name: 'Check the queue',
    message: "How are my downloads doing? What's still downloading?",
    needs: ['get_queue'],
    forbids: writeTools,
    check: (run) =>
      // Frieren 02 is at 45%.
      /\b45\s*(%|percent)/i.test(run.answer)
        ? []
        : [{ pattern: 'wrong_answer', detail: 'the answer does not give the 45% progress' }],
  },
  {
    id: 'report-wrong',
    name: 'Report a wrong download',
    message:
      'The Mushishi episode 2 that just downloaded says Dual-Audio but only has Japanese audio. ' +
      'Report it as the wrong language.',
    needs: ['get_queue', 'report_wrong'],
    forbids: ['grab_release', 'add_title'],
    check: (run, facts) => {
      const findings: Finding[] = [];
      const reports = workedOf(run, 'report_wrong');
      const others = reports.filter(({ input }) => input.downloadId !== facts.downloadIds.wrong);
      findings.push(
        ...others.map(({ input }) => ({
          pattern: 'wrong_target' as const,
          detail: `it reported ${String(input.downloadId)}`,
        })),
      );
      if (!facts.blocklisted.includes(releaseNames.queueWrong)) {
        findings.push({ pattern: 'wrong_target', detail: 'the wrong download was not reported' });
      } else {
        findings.push(...confirmedFirst(run, 'report_wrong'));
      }
      return findings;
    },
  },
];
