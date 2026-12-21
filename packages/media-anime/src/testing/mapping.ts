import { readFileSync } from 'node:fs';
import type { LibraryItem, MetadataChildren, MetadataTitle, Title } from '@arrhub/contracts';
import { FakeMetadataProvider } from '@arrhub/contracts/fakes';
import type { FakeMetadataEntry } from '@arrhub/contracts/fakes';
import { animeNumbering, fetchAnimeEpisodes } from '../library.js';
import { parseAnimeList } from '../mapping/anime-lists.js';
import { parseFribbList } from '../mapping/fribb.js';
import { AnimeMapping } from '../mapping/mapping.js';
import { animeItem, episode } from './anime.js';

/** A file of the committed subset of the two lists, in `src/mapping/fixtures`. */
export const mappingFixture = (name: 'anime-list.xml' | 'anime-list-mini.json'): string =>
  readFileSync(new URL(`../mapping/fixtures/${name}`, import.meta.url), 'utf8');

/** The committed subset of the lists, joined. */
export const fixtureMapping = (): AnimeMapping =>
  AnimeMapping.join(
    parseAnimeList(mappingFixture('anime-list.xml')),
    parseFribbList(JSON.parse(mappingFixture('anime-list-mini.json'))),
  );

type AniListEntry = [id: string, title: string, episodes: number, prequel?: string];

/**
 * AniList entries the fixture lists map, as AniList has them: one entry per cour or part, each
 * numbered from 1, linked to the one before by `prequel`. Counts are AniList's at the time of
 * writing; the last of a show still airing is cut short.
 */
const entries: AniListEntry[] = [
  ['16498', 'Shingeki no Kyojin', 25],
  ['20958', 'Shingeki no Kyojin 2', 12, '16498'],
  ['99147', 'Shingeki no Kyojin 3', 12, '20958'],
  ['104578', 'Shingeki no Kyojin 3 Part 2', 10, '99147'],
  ['110277', 'Shingeki no Kyojin: The Final Season', 16, '104578'],
  ['131681', 'Shingeki no Kyojin: The Final Season Part 2', 12, '110277'],
  ['108465', 'Mushoku Tensei: Isekai Ittara Honki Dasu', 11],
  ['127720', 'Mushoku Tensei: Isekai Ittara Honki Dasu Part 2', 12, '108465'],
  ['146065', 'Mushoku Tensei II: Isekai Ittara Honki Dasu', 12, '127720'],
  ['166873', 'Mushoku Tensei II: Isekai Ittara Honki Dasu Part 2', 12, '146065'],
  ['178789', 'Mushoku Tensei III: Isekai Ittara Honki Dasu', 12, '166873'],
  ['269', 'BLEACH', 366],
  ['116674', 'BLEACH: Sennen Kessen-hen', 13, '269'],
  ['159322', 'BLEACH: Sennen Kessen-hen - Ketsubetsu-tan', 13, '116674'],
  ['169755', 'BLEACH: Sennen Kessen-hen - Soukoku-tan', 14, '159322'],
  ['185874', 'BLEACH: Sennen Kessen-hen - Kashin-tan', 13, '169755'],
  ['21', 'ONE PIECE', 1170],
  ['154587', 'Sousou no Frieren', 28],
  ['182255', 'Sousou no Frieren 2nd Season', 10, '154587'],
];

const children = (count: number): Extract<MetadataChildren, { kind: 'episodes' }> => ({
  kind: 'episodes',
  seasons: [{ seasonNumber: 1 }],
  episodes: Array.from({ length: count }, (_, index) => ({
    seasonNumber: 1,
    episodeNumber: index + 1,
    absoluteNumber: index + 1,
  })),
});

export const aniListTitle = (id: string): MetadataTitle => {
  const entry = entries.find(([known]) => known === id);
  if (!entry) throw new Error(`no AniList fixture ${id}`);
  const [, title, episodeCount, prequel] = entry;
  return {
    mediaType: 'anime',
    title,
    externalIds: { anilist: id },
    alternativeTitles: [],
    format: 'tv',
    episodeCount,
    ...(prequel !== undefined && {
      relations: [{ title: prequel, externalIds: { anilist: prequel }, relation: 'prequel' }],
    }),
  };
};

/** AniList with the entries above and their episodes. */
export const fixtureAniList = (): FakeMetadataProvider =>
  new FakeMetadataProvider({
    id: 'anilist',
    entries: entries.map(([id, , count]): FakeMetadataEntry => ({
      title: aniListTitle(id),
      children: children(count),
    })),
  });

/**
 * A fixture entry as the library stores it: numbered with the mapping, or with the simple offset
 * when `mapping` is undefined, and with the titles given.
 */
export async function libraryAnime(
  id: string,
  mapping: AnimeMapping | undefined,
  title: Partial<Title> & Pick<Title, 'title'>,
): Promise<LibraryItem> {
  const aniList = fixtureAniList();
  const found = aniListTitle(id);
  const numbering = await animeNumbering(aniList, found, {}, mapping);
  const placed = await fetchAnimeEpisodes(aniList, found, numbering);
  const item = animeItem(
    { ...title, externalIds: { anilist: id } },
    (placed?.episodes ?? []).map((placedEpisode) =>
      episode(placedEpisode.seasonNumber, placedEpisode.episodeNumber, {
        absoluteNumber: placedEpisode.absoluteNumber,
      }),
    ),
  );
  return item;
}

/** English titles in AniList's style for the entries above, beside their romaji titles. */
const englishTitles: Record<string, string> = {
  '16498': 'Attack on Titan',
  '20958': 'Attack on Titan Season 2',
  '99147': 'Attack on Titan Season 3',
  '104578': 'Attack on Titan Season 3 Part 2',
  '110277': 'Attack on Titan Final Season',
  '131681': 'Attack on Titan Final Season Part 2',
  '108465': 'Mushoku Tensei: Jobless Reincarnation',
  '127720': 'Mushoku Tensei: Jobless Reincarnation Part 2',
  '146065': 'Mushoku Tensei: Jobless Reincarnation Season 2',
  '166873': 'Mushoku Tensei: Jobless Reincarnation Season 2 Part 2',
  '178789': 'Mushoku Tensei: Jobless Reincarnation Season 3',
  '269': 'Bleach',
  '116674': 'BLEACH: Thousand-Year Blood War',
  '159322': 'BLEACH: Thousand-Year Blood War - The Separation',
  '169755': 'BLEACH: Thousand-Year Blood War - The Conflict',
  '185874': 'BLEACH: Thousand-Year Blood War - The Calamity',
  '154587': "Frieren: Beyond Journey's End",
  '182255': "Frieren: Beyond Journey's End Season 2",
};

/** AniList ids of the fixture entries, each show's from first to last. */
export const fixtureShows = {
  attackOnTitan: ['16498', '20958', '99147', '104578', '110277', '131681'],
  mushokuTensei: ['108465', '127720', '146065', '166873', '178789'],
  bleach: ['269', '116674', '159322', '169755', '185874'],
  onePiece: ['21'],
  frieren: ['154587', '182255'],
} as const;

/** A fixture entry as the library stores it, with its romaji and English titles. */
export const libraryEntry = (id: string, mapping: AnimeMapping | undefined): Promise<LibraryItem> =>
  libraryAnime(id, mapping, {
    title: aniListTitle(id).title,
    alternativeTitles: englishTitles[id] === undefined ? [] : [englishTitles[id]],
  });
