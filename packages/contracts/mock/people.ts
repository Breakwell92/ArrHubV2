import type {
  CastMember,
  Character,
  DiscoverProvider,
  MetadataResult,
  Person,
  PersonCredit,
  TitleDetails,
} from '@arrhub/contracts';
import { fail } from './problem.js';

/*
 * The Discover detail and person views. Every person here is made up, and so is every photo: the
 * image route draws a plain portrait for each.
 */

interface MockPerson {
  personId: string;
  name: string;
  biography: string;
  birthday: string;
}

/** Actors in films and series, as TMDB would have them. */
const actors: readonly MockPerson[] = (
  [
    ['700001', 'Ada Fernwood', '1984-06-30'],
    ['700002', 'Bram Oakley', '1971-11-02'],
    ['700003', 'Cleo Marchetti', '1990-03-18'],
    ['700004', 'Dev Ashcombe', '1979-09-09'],
    ['700005', 'Elsie Thornquist', '1996-01-25'],
    ['700006', 'Felix Underhay', '1965-12-12'],
  ] as const
).map(([personId, name, birthday]) => ({
  personId,
  name,
  birthday,
  biography: `${name} is a made-up actor in the mock server, born on the coast.`,
}));

/** Voice actors, as AniList would have them: a Japanese and an English voice for each part. */
const voices: readonly (MockPerson & { language: 'japanese' | 'english' })[] = (
  [
    ['800001', 'Mio Takarada', 'japanese', '1995-02-14'],
    ['800002', 'Ren Hoshikawa', 'japanese', '1988-07-07'],
    ['800003', 'Jo Pennant', 'english', '1992-05-05'],
    ['800004', 'Sam Whitlock', 'english', '1985-10-31'],
  ] as const
).map(([personId, name, language, birthday]) => ({
  personId,
  name,
  language,
  birthday,
  biography: `${name} is a made-up voice actor in the mock server.`,
}));

const characterNames = ['Sora Hanabi', 'Old Kite', 'Captain Mochi', 'Yuzu the Fox'];
const parts = ['The Ferryman', 'Mara Quill', 'Detective Lowe', 'The Neighbour'];
const genresOf: Record<MetadataResult['mediaType'], string[]> = {
  film: ['Drama', 'Mystery'],
  series: ['Drama', 'Comedy'],
  anime: ['Adventure', 'Fantasy'],
  music: [],
  game: [],
};

const photoOf = (personId: string) => `/api/images/person-${personId}`;

/** A number from a title, so the same title always has the same cast. */
const seedOf = (result: MetadataResult) =>
  Array.from(result.title).reduce((sum, letter) => sum + letter.charCodeAt(0), 0);

/** Three of the actors for a film or series. */
const castOf = (result: MetadataResult): CastMember[] => {
  const seed = seedOf(result);
  return [0, 1, 2].map((offset) => {
    const actor = actors[(seed + offset * 2) % actors.length] as MockPerson;
    return {
      personId: actor.personId,
      name: actor.name,
      character: parts[(seed + offset) % parts.length] ?? 'Themselves',
      photoUrl: photoOf(actor.personId),
    };
  });
};

/** Two characters for an anime, each with a Japanese and an English voice. */
const charactersOf = (result: MetadataResult): Character[] => {
  const seed = seedOf(result);
  const japanese = voices.filter((voice) => voice.language === 'japanese');
  const english = voices.filter((voice) => voice.language === 'english');
  return [0, 1].map((offset) => {
    const voiced = [
      japanese[(seed + offset) % japanese.length],
      english[(seed + offset) % english.length],
    ].flatMap((voice) =>
      voice
        ? [
            {
              personId: voice.personId,
              name: voice.name,
              language: voice.language,
              photoUrl: photoOf(voice.personId),
            },
          ]
        : [],
    );
    return {
      name: characterNames[(seed + offset) % characterNames.length] ?? 'Someone',
      role: offset === 0 ? ('main' as const) : ('supporting' as const),
      voiceActors: voiced,
    };
  });
};

const providerOf = (result: MetadataResult): DiscoverProvider =>
  result.mediaType === 'anime' ? 'anilist' : 'tmdb';

const idOf = (result: MetadataResult, provider: DiscoverProvider) =>
  provider === 'anilist' ? result.externalIds.anilist : result.externalIds.tmdb;

/**
 * The detail and person views over what the mock's metadata providers know. With `tmdb` off, as
 * when there is no TMDB key, films, series and their people answer 503.
 */
export const createMockPeople = (metadata: () => MetadataResult[], tmdb: () => boolean) => {
  const needTmdb = (provider: DiscoverProvider) => {
    if (provider === 'tmdb' && !tmdb()) fail(503, 'There is no TMDB key');
  };

  const details = (params: {
    provider: DiscoverProvider;
    mediaType: 'film' | 'series' | 'anime';
    id: string;
  }): TitleDetails => {
    needTmdb(params.provider);
    const all = metadata();
    const item =
      all.find(
        (result) =>
          result.mediaType === params.mediaType &&
          providerOf(result) === params.provider &&
          idOf(result, params.provider) === params.id,
      ) ?? fail(404, 'No such title');
    const anime = item.mediaType === 'anime';
    return {
      provider: params.provider,
      item,
      runtimeMinutes: anime ? 24 : item.mediaType === 'film' ? 112 : 48,
      ...(item.mediaType === 'series' && { seasonCount: 2 }),
      ...(anime && { episodeCount: 12 }),
      genres: genresOf[item.mediaType],
      rating: 7.5,
      cast: anime ? [] : castOf(item),
      characters: anime ? charactersOf(item) : [],
      recommendations: all
        .filter((result) => result.mediaType === item.mediaType && result !== item)
        .slice(0, 6),
    };
  };

  const person = (params: { provider: DiscoverProvider; id: string }): Person => {
    needTmdb(params.provider);
    const found =
      (params.provider === 'tmdb' ? actors : voices).find(
        (entry) => entry.personId === params.id,
      ) ?? fail(404, 'No such person');
    const credits = metadata().flatMap((item): PersonCredit[] => {
      if (providerOf(item) !== params.provider || idOf(item, params.provider) === undefined) {
        return [];
      }
      if (item.mediaType === 'anime') {
        const character = charactersOf(item).find((entry) =>
          entry.voiceActors.some((voice) => voice.personId === found.personId),
        );
        return character ? [{ item, role: character.name, knownFor: false }] : [];
      }
      const member = castOf(item).find((entry) => entry.personId === found.personId);
      return member
        ? [{ item, ...(member.character && { role: member.character }), knownFor: false }]
        : [];
    });
    // The first two are what they are known for, then the newest first.
    const [first, second, ...rest] = credits;
    const known = [first, second].flatMap((credit) =>
      credit ? [{ ...credit, knownFor: true }] : [],
    );
    return {
      provider: params.provider,
      personId: found.personId,
      name: found.name,
      biography: found.biography,
      photoUrl: photoOf(found.personId),
      birthday: found.birthday,
      department: params.provider === 'tmdb' ? 'Acting' : 'Voice Actor',
      credits: [
        ...known,
        ...rest.sort((left, right) => (right.item.year ?? 0) - (left.item.year ?? 0)),
      ],
    };
  };

  /** The name to draw on a person's photo, for the image route. */
  const photoName = (imageId: string) => {
    const personId = /^person-(\d+)$/.exec(imageId)?.[1];
    return [...actors, ...voices].find((entry) => entry.personId === personId)?.name;
  };

  return { details, person, photoName };
};
