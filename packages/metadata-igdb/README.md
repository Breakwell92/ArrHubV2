# @arrhub/metadata-igdb

Games from [IGDB](https://www.igdb.com/), as a `MetadataProvider` from `@arrhub/contracts`.

```ts
const igdb = new IgdbMetadataProvider({ clientId, clientSecret, cache });

await igdb.search({ mediaType: 'game', text: 'The Witcher 3', year: 2015 });
await igdb.get({ mediaType: 'game', source: 'igdb', id: '1942' });
await igdb.game({ mediaType: 'game', source: 'igdb', id: '1942' });
```

It answers for `game` only, by IGDB id.

- **search** asks `/games` with `search "…"`, leaving out editions (`version_parent = null`) and games with IGDB's adult theme. A year limits it to games first released that year, in UTC. Quotes and backslashes are taken out of the text, so it can't end the Apicalypse string.
- **get** gives the game as a `MetadataTitle`: name, first release date, summary, alternative names and the cover at `t_cover_big` (264 × 374).
- **game** gives the same title, plus the platforms the game is on and its release dates per platform and region, earliest first. `MetadataTitle` has no place for these, so they are this package's own types for now (see below). Each platform has IGDB's id and name and ArrHub's `GamePlatform`, or `other` for one ArrHub doesn't list. Each release date says how exact it is: a day, month, quarter, year, or unknown (IGDB's TBD).
- **getChildren** and **discover** answer nothing: games have no episodes or tracks, and IGDB has no Discover rows yet.

One request answers both `get` and `game`: platforms, release dates and the cover are expanded in it, and the answer is cached once.

## Platforms and release dates are not in the contract

`MetadataProvider` can express a game as a title, but not its platforms or its release dates per platform and region. Rather than change `@arrhub/contracts` inside this ticket, `IgdbGame`, `IgdbPlatform` and `IgdbReleaseDate` live here. Something that needs them, such as the games media module, should move them to a Contract ticket first.

## The keys

IGDB signs in through Twitch. Register an application in the [Twitch developer console](https://dev.twitch.tv/console/apps) (it needs two-factor sign-in on the Twitch account), with `http://localhost` as its OAuth redirect and the category _Application Integration_, and create a client secret for it.

The server reads them from `ARRHUB_SECRET_IGDB_CLIENT_ID` and `ARRHUB_SECRET_IGDB_CLIENT_SECRET`, or `secrets.igdb_client_id` and `secrets.igdb_client_secret` in its configuration file. IGDB stays off without both.

The provider gets an app access token from `https://id.twitch.tv/oauth2/token` with the client-credentials grant, sending the id and secret in the form body rather than the query string IGDB's docs show. The token stays in memory, never in the cache. It is replaced 5 minutes before it runs out (or at half its life, if that is sooner), and once more when IGDB answers 401. Neither the secret nor a token goes into an error, a cache key or a cached answer.

## Rate limit and caching

IGDB allows 4 requests a second and 8 open at once. The client spaces requests 250 ms apart and keeps at most 8 open. After a 429 it sends nothing until the `Retry-After` time has passed, or a second if there is none, and fails at once with `rate_limited` until then.

The provider takes a `ResponseCache` with `get` and `set`. The server stores answers in the database's `cache` table, under `igdb`. The key is the endpoint and the Apicalypse query. Only the fields the provider reads are kept, and a cached answer that no longer fits the schema is fetched again. Searches and games are kept for a day.

## Tests, and what to check with a live key

The tests never call IGDB or Twitch. The answers in `fixtures` are **hand-made**, not recordings: there was no key to record with. Their shapes come from IGDB's API v4 docs at api-docs.igdb.com, and the Twitch error from Twitch's docs. The game data in them is made up where it matters to a test.

Taken from the docs, or from memory of them where the docs page was too long to read whole, so check each against a live key and replace the fixtures with real recordings:

- The token answer's fields (`access_token`, `expires_in`, `token_type`), and that Twitch accepts the id and secret in a form body. Its docs show both ways.
- Twitch's error statuses: 400 for an unknown client id and 403 for a wrong secret.
- That IGDB answers an expired token with 401, and whether it sends `Retry-After` with a 429.
- The nested expansions `release_dates.release_region.region`, `release_dates.date_format.format` and `release_dates.platform.name` in one query.
- `release_region` and `date_format` replace the deprecated `region` and `category`. Both are asked for, and the new ones win. The region names and numbers (1 europe to 10 brazil) and the date formats (`YYYYMMMMDD`, `YYYYMMMM`, `YYYY`, `YYYYQ1`–`YYYYQ4`, `TBD`, numbered 0 to 7) are from memory of the docs.
- The platform ids in `map.ts`, such as 6 for Windows, 167 for PS5, 169 for Xbox Series X|S and 508 for Switch 2.
- 42 as the id of the Erotic theme.
- That `search` and `where` can go together, and that an unknown id gives an empty list.

The server only fetches images from hosts it knows, in `apps/server/src/routes/images/image-address.ts`. `images.igdb.com` is not one yet, so covers are not served through the server until it is added there.
