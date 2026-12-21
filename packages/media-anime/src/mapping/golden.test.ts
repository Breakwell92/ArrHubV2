import { loadReleaseCases } from '@arrhub/contracts/testing';
import { findReleaseEpisodes } from '@arrhub/media-series';
import { animeReleaseParser } from '@arrhub/parser';
import { describe, expect, it } from 'vitest';
import { animeNumbers } from '../match.js';
import { fixtureMapping, libraryAnime } from '../testing/mapping.js';

const mapping = fixtureMapping();
const cases = new Map(loadReleaseCases({ mediaType: 'anime' }).map((entry) => [entry.id, entry]));

/**
 * Golden anime names whose episodes depend on the mapping: each with the AniList entry it is for,
 * and the TVDB episodes it holds, as `season x episode` from first to last.
 */
const dependent: [id: string, anilist: string, held: [first: string, last: string]][] = [
  // Attack on Titan Season 3 Part 2 is the rest of TVDB's season 3, not a season 4.
  ['nyaa-1478943', '104578', ['3x13', '3x22']],
  // Its Final Season is TVDB's season 4, though five AniList entries come before it.
  ['nyaa-1944879', '110277', ['4x1', '4x16']],
  // Mushoku Tensei's two-cour seasons are one TVDB season each.
  ['nyaa-2144343', '178789', ['3x7', '3x7']],
  // Bleach's Thousand-Year Blood War is season 17 at TVDB, each cour numbered on.
  ['nyaa-2182572', '185874', ['17x50', '17x50']],
  ['nyaa-2144755', '185874', ['17x43', '17x43']],
  ['nyaa-2197252', '185874', ['17x50', '17x50']],
  ['nyaa-2197823', '185874', ['17x41', '17x50']],
  // One Piece is one AniList entry over 23 TVDB seasons.
  ['nyaa-2197734', '21', ['23x9', '23x9']],
];

/** Names that read the same either way, which the mapping must not break. */
const unchanged: [id: string, anilist: string, held: [first: string, last: string]][] = [
  ['nyaa-2080521', '182255', ['2x2', '2x2']],
  ['nyaa-922999', '20958', ['2x1', '2x1']],
];

const heldBy = async (id: string, anilist: string, withMapping: boolean) => {
  const entry = cases.get(id);
  if (!entry) throw new Error(`no golden case ${id}`);
  const item = await libraryAnime(anilist, withMapping ? mapping : undefined, { title: 'Any' });
  const release = animeReleaseParser.parse(entry.name);
  const mapped = withMapping ? mapping.forAniList(anilist) : undefined;
  const lookup = findReleaseEpisodes(animeNumbers(release, item.episodes, mapped), item.episodes);
  if (!lookup.found) return lookup.reason;
  const codes = lookup.episodes.map((e) => `${String(e.seasonNumber)}x${String(e.episodeNumber)}`);
  return [codes.at(0), codes.at(-1)];
};

// Titles are not the mapping's to match, so these check only the episodes each name holds.
describe('golden anime names that depend on the mapping', () => {
  it.each(dependent)(
    '%s holds the right TVDB episodes with the mapping',
    async (id, anilist, held) => {
      expect(await heldBy(id, anilist, true)).toEqual(held);
    },
  );

  it.each(dependent)('%s does not with the simple offset', async (id, anilist, held) => {
    expect(await heldBy(id, anilist, false)).not.toEqual(held);
  });

  it.each(unchanged)('%s holds the same episodes either way', async (id, anilist, held) => {
    expect(await heldBy(id, anilist, true)).toEqual(held);
    expect(await heldBy(id, anilist, false)).toEqual(held);
  });
});
