import { parseXml, XmlDocumentType, XmlElement } from '@rgrove/parse-xml';

/**
 * Where a run of an AniDB entry's regular episodes sits at TVDB, from one `<mapping>` of
 * Anime-Lists. A range moves episodes `start` to `end` by `offset`. A list names single episodes:
 * `;1-5;2-6+7;3-0;` sends episode 1 to 5, episode 2 to 6 and 7, and says episode 3 has none.
 */
export interface EpisodeMapping {
  tvdbSeason: number;
  start?: number;
  /** Absent for a range that runs on, as the last one of a show still airing does. */
  end?: number;
  offset: number;
  /** AniDB episode to TVDB episodes. An empty list means TVDB has no such episode. */
  episodes: Record<number, number[]>;
}

/** One AniDB entry as Anime-Lists places it at TVDB. Only entries with a TVDB series are kept. */
export interface AnimeListEntry {
  anidbId: number;
  tvdbId: number;
  /** TVDB's season for episodes no mapping names, or `absolute` for TVDB's absolute order. */
  defaultSeason: number | 'absolute';
  /** Added to each episode number no mapping names. */
  episodeOffset: number;
  /** Mappings of regular episodes, in the list's order. Specials are left out. */
  mappings: EpisodeMapping[];
}

/** Why a mapping list could not be read. Its message never quotes the document. */
export class MappingListError extends Error {
  override readonly name = 'MappingListError';
}

// Not allowed in XML, as themselves or as references.
const invalidCharacters =
  // eslint-disable-next-line no-control-regex
  /[\0-\x08\x0b\x0c\x0e-\x1f\ufffe\uffff]|&#(?:x0*(?:[0-8bcef]|1[\da-f])|0*(?:[0-8]|1[124-9]|2\d|3[01]));/gi;

const elements = (parent: XmlElement, name: string): XmlElement[] =>
  parent.children.filter(
    (node): node is XmlElement => node instanceof XmlElement && node.name === name,
  );

/** A whole number, signed or not. Undefined for anything else, an empty value included. */
const integer = (text: string | undefined): number | undefined => {
  const value = /^\s*[-+]?\d+\s*$/.test(text ?? '') ? Number(text) : undefined;
  return Number.isSafeInteger(value) ? value : undefined;
};

/** `;1-5;2-6+7;3-0;` as a record. Pairs that don't read as numbers are skipped. */
export const parseEpisodeList = (text: string): Record<number, number[]> => {
  const episodes: Record<number, number[]> = {};
  for (const pair of text.split(';')) {
    const match = /^\s*(\d+)-(\d+(?:\+\d+)*)\s*$/.exec(pair);
    if (!match?.[1] || !match[2]) continue;
    const targets = match[2]
      .split('+')
      .map(Number)
      .filter((number) => number > 0);
    episodes[Number(match[1])] = targets;
  }
  return episodes;
};

const parseMapping = (element: XmlElement): EpisodeMapping | undefined => {
  const { attributes } = element;
  // Specials and other kinds of episode aren't in AniList's lists, so only regular ones count.
  if (integer(attributes.anidbseason) !== 1) return undefined;
  // Mappings for TMDB only carry tmdbseason.
  const tvdbSeason = integer(attributes.tvdbseason);
  if (tvdbSeason === undefined || tvdbSeason < 0) return undefined;
  const start = integer(attributes.start);
  const end = integer(attributes.end);
  return {
    tvdbSeason,
    ...(start !== undefined && { start }),
    ...(end !== undefined && { end }),
    offset: integer(attributes.offset) ?? 0,
    episodes: parseEpisodeList(element.text),
  };
};

/** An `<anime>` element, or undefined when it has no TVDB series, as films and OVAs often don't. */
const parseEntry = (element: XmlElement): AnimeListEntry | undefined => {
  const { attributes } = element;
  const anidbId = integer(attributes.anidbid);
  const tvdbId = integer(attributes.tvdbid);
  if (anidbId === undefined || tvdbId === undefined || anidbId < 1 || tvdbId < 1) return undefined;
  const season = attributes.defaulttvdbseason?.trim();
  const defaultSeason = season === 'a' ? 'absolute' : integer(season);
  if (defaultSeason === undefined || (defaultSeason !== 'absolute' && defaultSeason < 0)) {
    return undefined;
  }
  const mappings = elements(element, 'mapping-list')
    .flatMap((list) => elements(list, 'mapping'))
    .map(parseMapping)
    .filter((mapping) => mapping !== undefined);
  return {
    anidbId,
    tvdbId,
    defaultSeason,
    episodeOffset: integer(attributes.episodeoffset) ?? 0,
    mappings,
  };
};

/**
 * Anime-Lists' `anime-list.xml`: each AniDB entry's TVDB series, season and offset, and mappings
 * for episodes that don't follow them. Entries without a TVDB series are left out. The parser never
 * expands custom entities, and a DTD is refused.
 */
export function parseAnimeList(xml: string): AnimeListEntry[] {
  let document;
  try {
    document = parseXml(xml.trimStart().replace(invalidCharacters, ''), {
      ignoreUndefinedEntities: true,
      preserveDocumentType: true,
    });
  } catch {
    throw new MappingListError('the Anime-Lists file is not valid XML');
  }
  if (document.children.some((node) => node instanceof XmlDocumentType)) {
    throw new MappingListError('the Anime-Lists file has a DTD, which is not allowed');
  }
  const root = document.root;
  if (root?.name !== 'anime-list') {
    throw new MappingListError('the Anime-Lists file has no anime-list element');
  }
  return elements(root, 'anime')
    .map(parseEntry)
    .filter((entry) => entry !== undefined);
}
