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
