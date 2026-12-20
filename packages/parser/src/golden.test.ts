import { readFileSync } from 'node:fs';
import { ParsedReleaseSchema, type ParsedRelease, type ReleaseParser } from '@arrhub/contracts';
import { loadReleaseCases, type ReleaseCase } from '@arrhub/contracts/testing';
import { describe, expect, it } from 'vitest';
import { animeReleaseParser, filmReleaseParser, seriesReleaseParser } from './index.js';

const MINIMUM_PASS_RATE = 0.95;

const knownIssues = [
  ...readFileSync(new URL('../KNOWN_ISSUES.md', import.meta.url), 'utf8').matchAll(
    /^\| `([a-z0-9-]+)`/gm,
  ),
].map((match) => match[1] ?? '');

const asTitle = (value: string | null | undefined) =>
  (value ?? '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, '')
    .replace(/\s+/g, ' ')
    .trim();
const asSet = (values: readonly string[]) => JSON.stringify([...new Set(values)].sort());

/** The labelled fields that the parser got wrong, with what it gave. */
function findMistakes(entry: ReleaseCase, parsed: ParsedRelease): string[] {
  const mistakes: string[] = [];
  const check = (field: string, matches: boolean, actual: unknown) => {
    if (!matches) mistakes.push(`${field} is ${JSON.stringify(actual ?? null)}`);
  };

  const { title, alternativeTitles, ...fields } = entry.expected;
  const parsedTitles = [parsed.title, ...parsed.alternativeTitles];
  if (alternativeTitles !== undefined) {
    // The name doesn't say which title is the main one.
    const expected = [title, ...alternativeTitles].map(asTitle);
    check('titles', asSet(parsedTitles.map(asTitle)) === asSet(expected), parsedTitles);
  } else if (title !== undefined) {
    check('title', asTitle(parsed.title) === asTitle(title), parsed.title);
  }
  for (const [field, expected] of Object.entries(fields)) {
    const actual = parsed[field as keyof typeof fields];
    check(field, JSON.stringify(actual ?? null) === JSON.stringify(expected), actual);
  }

  const { audioLanguages, subtitleLanguages, languageTokens } = parsed;
  const name = entry.language?.name;
  if (name !== undefined) {
    const { audio, subtitles, claims } = name;
    check('audioLanguages', asSet(audioLanguages) === asSet(audio ?? []), audioLanguages);
    check(
      'subtitleLanguages',
      asSet(subtitleLanguages) === asSet(subtitles ?? []),
      subtitleLanguages,
    );
    if (claims.length > 0 || audio !== null || subtitles !== null) {
      check('languageTokens', languageTokens.length > 0, languageTokens);
    }
  }
  if (entry.tags.includes('name_says_nothing')) {
    check('languageTokens', languageTokens.length === 0, languageTokens);
  }
  return mistakes;
}

const suites: [ReleaseCase['mediaType'], ReleaseParser][] = [
  ['film', filmReleaseParser],
  ['series', seriesReleaseParser],
  ['anime', animeReleaseParser],
];

describe.each(suites)('golden %s names', (mediaType, parser) => {
  const results = loadReleaseCases({ mediaType }).map((entry) => {
    const parsed = parser.parse(entry.name);
    return { entry, parsed, mistakes: findMistakes(entry, parsed) };
  });
  const failed = results.filter(({ mistakes }) => mistakes.length > 0);

  it('match every label in at least 95% of the cases', () => {
    const passed = results.length - failed.length;
    console.info(`${mediaType}: ${String(passed)} of ${String(results.length)} golden names pass`);
    expect(passed / results.length).toBeGreaterThanOrEqual(MINIMUM_PASS_RATE);
  });

  it('fail only where KNOWN_ISSUES.md says so', () => {
    const unlisted = failed
      .filter(({ entry }) => !knownIssues.includes(entry.id))
      .map(({ entry, mistakes }) => `${entry.id} ${entry.name}: ${mistakes.join(', ')}`);
    expect(unlisted).toEqual([]);

    const nowPassing = results
      .filter(({ entry, mistakes }) => mistakes.length === 0 && knownIssues.includes(entry.id))
      .map(({ entry }) => entry.id);
    expect(nowPassing).toEqual([]);
  });

  it('give a valid ParsedRelease', () => {
    for (const { entry, parsed } of results) {
      expect(ParsedReleaseSchema.safeParse(parsed).error, entry.name).toBeUndefined();
    }
  });
});

it('lists each known issue once, by the id of a golden case', () => {
  const ids = loadReleaseCases({ mediaType: ['film', 'series', 'anime'] }).map((entry) => entry.id);
  expect(knownIssues.filter((id) => !ids.includes(id))).toEqual([]);
  expect(new Set(knownIssues).size).toBe(knownIssues.length);
});
