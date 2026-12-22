// The GraphQL queries, asking only for what schemas.ts checks. A cached answer is found by the
// query's name and variables, and checked again with its schema when read.

const summary = `
fragment summary on Media {
  id format isAdult countryOfOrigin episodes duration synonyms bannerImage
  title { romaji english native }
  description(asHtml: false)
  startDate { year month day }
  coverImage { extraLarge large }
}`;

export const searchQuery = `
query ($search: String, $year: String) {
  Page(perPage: 20) {
    media(search: $search, startDate_like: $year, type: ANIME, isAdult: false, sort: SEARCH_MATCH) {
      ...summary
    }
  }
}
${summary}`;

export const detailsQuery = `
query ($id: Int, $idMal: Int) {
  Media(id: $id, idMal: $idMal, type: ANIME) {
    ...summary
    studios(isMain: true) { nodes { name } }
    relations { edges { relationType node { id type title { romaji english native } } } }
  }
}
${summary}`;

export const scheduleQuery = `
query ($id: Int, $page: Int) {
  Media(id: $id, type: ANIME) {
    format episodes
    airingSchedule(page: $page, perPage: 50) {
      pageInfo { hasNextPage }
      nodes { episode airingAt }
    }
  }
}`;

const list = (filter: string) =>
  `Page(perPage: 20) { media(type: ANIME, isAdult: false, ${filter}) { ...summary } }`;

/** Three Discover rows in one request. */
export const listsQuery = `
query {
  trending: ${list('sort: TRENDING_DESC')}
  popular: ${list('sort: POPULARITY_DESC')}
  upcoming: ${list('status: NOT_YET_RELEASED, sort: POPULARITY_DESC')}
}
${summary}`;

export const recommendationsQuery = `
query ($id: Int) {
  Media(id: $id, type: ANIME) {
    recommendations(sort: RATING_DESC, perPage: 20) {
      nodes { mediaRecommendation { ...summary } }
    }
  }
}
${summary}`;

// Browsing for the AI's suggestions: the summary with genres, for the filters a person names.
const browseFields = `
fragment browse on Media {
  ...summary
  genres
}`;

const popularPage = (page: number) =>
  `Page(page: ${String(page)}, perPage: 50) { media(type: ANIME, isAdult: false, sort: POPULARITY_DESC) { ...browse } }`;

/** The 150 most popular anime with their genres, to make a Discover row for each genre from. */
export const genresQuery = `
query {
  first: ${popularPage(1)}
  second: ${popularPage(2)}
  third: ${popularPage(3)}
}
${browseFields}
${summary}`;

export const browseQuery = `
query ($search: String, $genres: [String], $tags: [String], $formats: [MediaFormat], $season: MediaSeason, $seasonYear: Int, $after: FuzzyDateInt, $before: FuzzyDateInt, $sort: [MediaSort], $perPage: Int) {
  Page(perPage: $perPage) {
    media(search: $search, genre_in: $genres, tag_in: $tags, format_in: $formats, season: $season, seasonYear: $seasonYear, startDate_greater: $after, startDate_lesser: $before, type: ANIME, isAdult: false, sort: $sort) {
      ...browse
    }
  }
}
${browseFields}
${summary}`;

export const browseLikeQuery = `
query ($id: Int) {
  Media(id: $id, type: ANIME) {
    recommendations(sort: RATING_DESC, perPage: 25) {
      nodes { mediaRecommendation { ...browse } }
    }
  }
}
${browseFields}
${summary}`;

// The detail and person views. Display only, though AniList's data may reach a model.

const person = `id name { full native } image { large }`;

export const viewQuery = `
query ($id: Int) {
  Media(id: $id, type: ANIME) {
    ...summary
    genres averageScore
    characters(sort: [ROLE, RELEVANCE, ID], perPage: 20) {
      edges {
        role
        node { id name { full } image { large } }
        japanese: voiceActors(language: JAPANESE, sort: [RELEVANCE, ID]) { ${person} }
        english: voiceActors(language: ENGLISH, sort: [RELEVANCE, ID]) { ${person} }
      }
    }
    recommendations(sort: RATING_DESC, perPage: 20) {
      nodes { mediaRecommendation { ...summary } }
    }
  }
}
${summary}`;

const credited = `
fragment credited on Media {
  ...summary
  type popularity
}`;

export const staffQuery = `
query ($id: Int) {
  Staff(id: $id) {
    ${person}
    description(asHtml: false)
    dateOfBirth { year month day }
    primaryOccupations
    characterMedia(sort: [POPULARITY_DESC], perPage: 50) {
      edges { characterRole node { ...credited } characters { name { full } } }
    }
    staffMedia(type: ANIME, sort: [POPULARITY_DESC], perPage: 25) {
      edges { staffRole node { ...credited } }
    }
  }
}
${credited}
${summary}`;
