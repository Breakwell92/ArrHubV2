# @arrhub/metadata-anilist

Anime from [AniList](https://anilist.co/), as a `MetadataProvider` from `@arrhub/contracts`. It needs no key.

```ts
const anilist = new AniListMetadataProvider({ cache });

await anilist.search({ mediaType: 'anime', text: 'Frieren', year: 2023 });
await anilist.get({ mediaType: 'anime', source: 'anilist', id: '154587' });
await anilist.getByMalId('52991');
await anilist.getChildren({ mediaType: 'anime', source: 'anilist', id: '154587' });
await anilist.discover({ mediaType: 'anime', library });
```

It answers for `anime` only, and looks up AniList ids only. `getByMalId` takes a MyAnimeList id, which the contract has no source for yet.

- **Titles.** The English title when there is one, else romaji. The native title is `originalTitle`. Romaji, English and the synonyms are alternative titles.
- **Language** comes from the country of origin: Japan is `ja`, Korea `ko`, China and Taiwan `zh`.
- **Format.** `TV_SHORT` counts as `tv`. `MUSIC` has no format.
- **Relations** are anime prequels and sequels only, which is all the contract holds.
- **External ids.** Only the AniList id. AniList's external links are official sites, streaming services and social media: none of them are AniDB, TVDB or TMDB.
- **getChildren** gives one season, numbered as AniList counts episodes. Air dates, in UTC, come from the airing schedule, which AniList only has for some anime. The schedule includes episodes still to air, so the next episode shows with its date. A film has no children.
- **discover** gives "Because you have X" from AniList's recommendations for three library anime, which change each day, then trending, popular and upcoming, which come in one request. A second request gets the 150 most popular anime, which make a row for each genre that at least 5 of them have, up to 20 long.
- Search and lists leave out adult anime. Discover rows also leave out anime with no cover.
- `posterUrl` is the largest cover, and `backdropUrl` the banner. The server serves its own copies.

## Rate limit

AniList allows 90 requests a minute, and 30 while its API is degraded, as it is now. The client spaces requests evenly, at 90 a minute or the lower limit AniList gives in `X-RateLimit-Limit`. A complex query can cost more than one request, so when `X-RateLimit-Remaining` reaches 0 the next request waits a minute. After a 429, nothing is sent until `Retry-After` has passed, a minute if it doesn't say, and calls fail at once with `rate_limited`. AniList blocks clients that ignore it.

Cached answers cost nothing. The client is per provider, so one server shares one limit.

## Caching

The provider takes a `ResponseCache`, as the TMDB provider does. The server stores answers in the database's `cache` table, under `anilist`. Only the fields the provider reads are kept.

| Answer                         | Kept for |
| ------------------------------ | -------- |
| Search, recommendations        | 1 day    |
| Details and airing schedules   | 12 hours |
| Trending, popular and upcoming | 6 hours  |

## AniList's terms

From [docs.anilist.co/guide/terms-of-use](https://docs.anilist.co/guide/terms-of-use):

- Free for non-commercial use, and for commercial use under $150 a month in revenue.
- The API may not be used as a backup or data storage service, and hoarding or mass collection of its data is not allowed. A short-lived cache of what a user asked for is neither.
- An app named with "AniList" must say it is unofficial.
- The terms say nothing about AI or machine learning, nor how long data may be cached.

## Tests

The tests never call AniList. The `docs-*` fixtures are the examples in AniList's docs: the getting-started answer, the 429, the API-disabled 403 and a query error. The others are **hand-made** in the shape AniList documents, as the docs have no full examples. Their values are close to AniList's real ones for Frieren, but trimmed, and an adult entry, a missing cover and the schedule are made up.
