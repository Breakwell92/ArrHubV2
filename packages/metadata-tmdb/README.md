# @arrhub/metadata-tmdb

Films and TV series from [TMDB](https://www.themoviedb.org/), as a `MetadataProvider` from `@arrhub/contracts`.

```ts
const tmdb = new TmdbMetadataProvider({ credential, cache });

await tmdb.search({ mediaType: 'film', text: 'Fight Club', year: 1999 });
await tmdb.get({ mediaType: 'series', source: 'imdb', id: 'tt0944947' });
await tmdb.getChildren({ mediaType: 'series', source: 'tmdb', id: '1399' });
await tmdb.discover({ mediaType: 'film', library });
```

It answers for `film` and `series` only. Anime belongs to AniList and TVDB.

- **get** takes a TMDB id, an IMDb id, or for a series a TVDB id. The other two are looked up with `/find` first.
- **getChildren** reads a series' seasons 20 at a time, appended to one request with `append_to_response=season/1,season/2,…`. A season with episodes that doesn't come back is an error, so a series is never saved with episodes missing.
- **discover** gives "Because you have X" for three library titles, then trending, popular and upcoming, then the 20 most popular in each genre. The three titles change each day. A row that fails is left out, unless they all fail. TMDB has no upcoming list for TV, so that row is series that start from today, most popular first. The upcoming films come from `/movie/upcoming`, which has no region, so some are already out somewhere. The genre rows come from `/discover`, one request after another because of the rate limit, and leave out titles with fewer than 100 votes. TMDB's genres differ between films and TV: Action and Adventure are one genre for TV.
- **details** and **person** feed the Discover detail and person views: a film (`append_to_response=credits,recommendations`) or series (`aggregate_credits`, for the cast across every season) in one request, and a person with `combined_credits`. Known-for is the eight titles with the most votes, then the rest newest first, each title once. Display only: none of it may reach a model.
- Lists leave out adult titles. Discover rows also leave out titles with no poster.
- `posterUrl` and `backdropUrl` are TMDB addresses, at `w500` and `w1280`. The server serves its own copies.

## The key

Use the **API Read Access Token** from TMDB's API settings page. It is the long one, and it goes in an `Authorization: Bearer` header. The short v3 API key works too, but it goes in the query string, where proxies and error reports can see it.

The server reads it from `ARRHUB_SECRET_TMDB`, or `secrets.tmdb` in its configuration file. TMDB stays off without one.

The key never goes into an error, a cache key or a cached answer. Errors carry no cause, because a failed `fetch` can quote the URL.

## Caching

The provider takes a `ResponseCache` with `get` and `set`, so it knows nothing of the database. The server stores answers in the database's `cache` table, under `tmdb`. Only the fields the provider reads are kept, and a cached answer that no longer fits the schema is fetched again.

| Answer                      | Kept for |
| --------------------------- | -------- |
| Search, details and seasons | 1 day    |
| Discover lists              | 6 hours  |
| Detail and person views     | 6 hours  |
| IMDb and TVDB id lookups    | 7 days   |

There is no client-side rate limit. TMDB allows about 40 requests a second, and answers 429 past that, which becomes a `rate_limited` error.

## TMDB's terms

- Nothing from TMDB may be kept for longer than 6 months. That includes images.
- The app must show TMDB's logo, less prominently than its own, and say that it uses the TMDB API but is not endorsed or certified by TMDB. The web UI's About page has to do this.
- The terms forbid using TMDB's API or content with an AI or machine learning application. ArrHub's AI pick and MCP server may count. Check this before TMDB data reaches either.

## Tests

The tests never call TMDB. They use the answers in `fixtures`, which are **not live recordings**: there was no key to record with. They are the examples in TMDB's API reference at developer.themoviedb.org, trimmed to three results a list and without fields the provider doesn't read. The docs have no example of an appended answer, so the tests put one together from the separate examples, and some stand in for others, as each test says. Run them against the live API once there is a key, and replace them with real recordings.
