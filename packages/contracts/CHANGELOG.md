# Changelog

All notable changes to `@arrhub/contracts` are documented here.

## [Unreleased]

- Updating the server from the app: `system.update`, `system.checkUpdate` and `system.installUpdate`
  (`ServerUpdate`), and the `update_available` event. All are for admins only.
- Android is a `GamePlatform`, in the new family `mobile` of `GamePlatformInfo`.
- Saving a game to a device: `files.createGameDownload` and `files.downloadGame` save a game's files
  for one platform, a lone file as it is and more as one ZIP (`GameDownload`).
- Initial contract surface: core domain types in `src/domain/**`, exported
  from `src/index.ts`.
- Only ids are branded; enums and primitives are plain values, so other
  packages can write e.g. `mediaType: 'film'`. `LanguageCode` keeps its brand.
- `InfoHash` accepts exactly 40 or exactly 64 hex characters; `Hash` stays
  64-only for stored device token hashes.
- `Title` carries the runtime and original language, and `ParsedRelease` an air
  date for daily shows.
- Library files, history, indexers, download client, AI and language settings
  and reputation are here too, so the API and the database share one shape.
  Secrets never appear in them, only `has...` flags.
- The REST API in `src/api/**`: one `defineRoute` object per route, in `routes`, which the server,
  client, mock and `openapi.json` all derive from. The conventions for sign-in, events, lists,
  changes, secrets and errors are in the description at the top of `src/api/openapi.ts`.
- Sign-in without a header: the event stream is read with `fetch`, which can send the device token.
  `<video>` and download links use short-lived signed URLs, and posters are open. The device token
  never goes in a URL. A cookie was the other choice, but it doesn't reach a second address (LAN and
  Tailscale) and needs CSRF protection.
- `@arrhub/contracts/client`: a typed client for browsers and Node, with `subscribe` for live events.
- `@arrhub/contracts/mock`: MSW handlers with seed data and simulated events. MSW is a
  devDependency, so use the mock only in development and tests.
- `pnpm build` writes `openapi.json`. In CI it fails when the committed file is out of date, and so
  does a test.
- Plugin interfaces in `src/plugins/**` for media type modules, metadata providers,
  indexers, download clients, language stages and the AI client, with `PluginError`
  for their failures. In-memory fakes are in `@arrhub/contracts/fakes`.
- `ParsedRelease` gained `alternativeTitles`, `complete`, `special`, `version` and
  `languageTokens`; `Title` gained `alternativeTitles`, `posterUrl`, `backdropUrl` and
  `waitForMatch`; `Release` gained `categories` and `attributes` (DEV-395).
- `LibraryItem.alternativeTitles` is gone: they are on the title.
- A rejected release has a `code` to group by, a Needs attention item can be about the server
  instead of a title, and reputation is kept per language claim (DEV-395).
- `@arrhub/contracts/testing`: `loadReleaseCases`, which reads the golden release names in
  `fixtures/releases`. For tests only (DEV-307).
- `backup`: list backups, back up now, restore one, and the schedule's folder, interval and how many
  to keep. A passphrase is only ever in a request body; the overview says whether one is held for
  the session. Additive (DEV-384).
- `media_folder_missing`: a Needs attention item about the server, raised while a film, series or
  anime has no media folder in the settings, and resolved once one is saved. It allows only
  `dismiss`; clients link to the media folder settings. `library.add` answers with `AddedTitle`,
  whose optional `warning: 'no_media_folder'` says the title has no folder to import into yet.
  Additive (DEV-416).
- `hard_links_unavailable`: a Needs attention item about the server, raised while a download folder
  and a library folder are on different mounts, so imports are copied instead of hard-linked, and
  resolved once they share one. It allows only `dismiss`. Additive (DEV-424).
- `subtitles`: English subtitles from OpenSubtitles. `getTitle` and `getFile` list each file's
  subtitle files beside it (`SidecarSubtitle`), where English subtitles were found (`english`),
  whether the language preference wants them (`needed`) and the last search; `find` searches now
  and saves the best beside the file; `read` gives a subtitle file as WebVTT for the player.
  `TitleSubtitles.enabled` is false, with a `message`, until there is an OpenSubtitles key and
  account. Additive (DEV-378).
- `plex`: get and change the Plex address and token, and test them, which lists Plex's libraries
  and their folders. The token is never sent back; `hasToken` says whether one is kept. Additive
  (DEV-422).

- `libraryImport`: `unmapped` lists the folders in a film, series or anime library folder that no
  title holds, each with the title and year read from its name, its video files and the metadata
  search's best match. `import` adds chosen folders as titles in that library folder and records
  their video files where they are, never moving, renaming or deleting one. Additive (DEV-421).
- Games (DEV-391), all additive: `ParsedRelease.game` (`ParsedGameRelease`: regions, version, and
  whether the release is only an update or only DLC); `SearchTarget.platform`, the platform a game's
  search is for; `IndexerQuery.categories`, an indexer's own categories to search in place of those
  mapped to the media type and platform; `AddTitle.platforms`, the platforms a game is wanted on;
  `LibraryTitleDetail.platforms` (`WantedGamePlatform`), each with its status. New `games` routes:
  `setPlatforms` (`PUT /api/library/:titleId/platforms`), and the settings' game category map,
  `categories` and `setCategories` (`/api/library/games/categories`), which list ArrHub's platforms
  and change which platforms an indexer's game categories hold. `GameRegionSchema` moved from
  `plugins/metadata.ts` to `domain/media.ts`, beside `GamePlatformSchema`, and is exported as before.

## Rules

- Later changes to the shared domain model go through a Contract ticket
  (DEV-306 or a follow-up Contract ticket), not inside a feature ticket.
- Schemas are the source of truth; TypeScript types are inferred with
  `z.infer`. Do not hand-write duplicate types.
- Everything must stay JSON-serialisable: dates are ISO 8601 strings, no
  `Date`, `Map`, `Set`, `bigint`, or transforms that change the type.
- Ids are branded string types. A release id must not be usable where a
  title id is expected.
- Never store a raw device token; only a hash of it.
- `migrate.arrDryRun` and `migrate.arrImport`: a read-only import from Radarr, Sonarr and Prowlarr.
  The request carries each app's address and API key, optional folder mappings and whether to
  record existing files. A dry run lists what would be added, updated or skipped and why. The keys
  are never stored or returned (DEV-331).
- `SystemStatus.tailscale`: whether the saved Tailscale address answers, absent when there is none
  (DEV-328).
- `LanguageStageContext.title` notes that it can come from TMDB and must not reach a model
  (DEV-346). A comment only; the shape is unchanged.
- `SearchRelease` gained `verdict` and `languageMatch` (`LanguageMatch`: `match`, `fallback` or
  `no_match`), so a search shows each judged release's language and how it meets the title's
  preference (DEV-357).
- The library scan (DEV-365): `library_mismatch`, a Needs attention kind for a file already in the
  library that fails its title's language preference, allowing `search_again`, `keep_anyway` and
  `dismiss`; `languageRoutes.scanLibrary` (`POST /api/language/library-scan`), which scans the
  whole library or one title; and `SystemStatus.libraryScan`, its progress (`LibraryScanStatus`).
- `ParsedRelease.part` (DEV-410): the part or cour of a season an anime name says it holds, as in
  "S3, Part 2" or "(Cour 4)", so a release is matched to the right AniList entry. Optional.
- `health` routes: a summary of indexer health and disk space, each indexer's success rate,
  average response time and backoff, cleanup suggestions, and removing a superseded library file.
  `Settings.diskSpaceWarningGb` sets the disk space warning (20 GB when absent, 0 for none), and
  `DiskSpace.low` marks a disk below it. `indexer_failing` allows `search_again`, which tests the
  indexer now (DEV-379).
- `copies.*`: smaller copies of a file for a phone, made with ffmpeg as queued jobs. Start one with a
  height (720 or 1080), an audio track and optional subtitles, follow it with the `copy_progress`
  event or `copies.get`, cancel it, and save it through a signed link once ready. `copies.list`
  gives estimated sizes. `copies.getSettings` and `copies.updateSettings` set how long copies are
  kept (7 days) and how much space they may take (DEV-381). Additive only.
- `queue.retryImport` (`POST /api/queue/:downloadItemId/import`): tries a failed import again now
  instead of waiting for the hourly retry, and answers with the queue item once it ends, imported or
  failed with the reason. 409 when the import hasn't failed or the download hasn't finished, 502
  when qBittorrent didn't answer. The mock has a download whose import failed, for Andor
  (DEV-415). Additive only.
- `feedback.*`: bug reports and feature requests, filed as Linear issues. `feedback.getConfig`,
  `feedback.updateConfig` and `feedback.test` hold and test the Linear key and project, and
  `feedback.send` (`POST /api/feedback`) answers with the new ticket's number and address. 409 when
  Linear isn't set up, 502 when it didn't take the report (DEV-426). Additive only.
- Games' platforms and release dates: `MetadataGame` is a game's `MetadataTitle` with its platforms
  (`MetadataGamePlatform`: ArrHub's `GamePlatform` with the provider's id, name and abbreviation)
  and its release dates per platform and region (`MetadataGameRelease`: a `GameRegion` and a
  `GameDatePrecision` of day, month, quarter, year or unknown, with only the parts that precision
  knows). A provider of games implements `MetadataGameDescriber.game(ref)`, found with
  `canDescribeGames`, as details are with `MetadataDescriber`; `MetadataTitle` and the REST API are
  unchanged. `FakeMetadataProvider` answers `game` from seeded `platforms` and `releaseDates`.
  Additive (DEV-428).
- Music (DEV-390), all additive. An album is a `music` title whose `externalIds.musicbrainz` is its
  release group; its tracks are its episodes, all in season 1, numbered in order across its discs.
  - Domain: `MusicArtist` (`MusicArtistId`), a library artist with whether their new albums are
    added (`monitored`, `albumTypes` of `AlbumType`, `includeSecondary`); `MusicAlbum`, what an
    album keeps beyond its title (the artist credit, the MusicBrainz artist ids, its types and the
    edition its tracks come from); `MusicTrack`, a track's disc, number on it, number as printed,
    length and recording. `MusicBrainzIdSchema` takes any UUID.
  - `ParsedRelease.music` (`ParsedMusic`): the artist, whether it is a discography and the years it
    spans, and the encoding: `AudioFormat`, lossless, bitrate, LAME preset, bit depth and sample
    rate. `source` holds CD, WEB, Vinyl, Cassette, SACD, DVD or Blu-ray for music.
  - `Quality.mediaType`: the one media type a quality is for, `music` for music's qualities, which
    are named by format and bitrate (`MP3-320`, `FLAC 24bit`). Absent for video qualities.
  - Metadata: `MetadataTrack.lengthSeconds`; `MetadataArtist`, `MetadataAlbum` (a music title with
    its artist credit and types), `MetadataAlbumEdition` and `MetadataAlbumEditionDetails` (an
    edition with its `MetadataAlbumTrack`s). A provider of music implements
    `MetadataMusicDescriber` (`searchArtists`, `artist`, `searchAlbums`, `album`, `artistAlbums`,
    `releases`, `release`), found with `canDescribeMusic`. `FakeMetadataProvider` answers them from
    seeded `artists` and each entry's `album` and `editions`.
  - `music` routes: list, look up (at MusicBrainz), add, get, change, refresh and remove artists, and
    `getAlbum`, an album's credit, edition and tracks. Single albums use `library.add`.
- `music.lookupTracks` (`GET /api/music/lookup/tracks`): songs at MusicBrainz by title and artist,
  each with the albums, EPs and singles it is on (`MetadataTrackMatch`), and the library title of
  those already added. `MetadataMusicDescriber` gained `searchTracks`. Additive for the REST API;
  a provider of music has to implement it.
- The mock has music and games (DEV-388), with made-up names: two artists and three albums with
  their tracks, three games wanted on their platforms, music qualities and two music profiles, and
  releases for an album and a game. A game search asks only for the platform it names, and
  `library.add` keeps a game's platforms. Additive only.
- `Title.format` keeps what AniList calls an anime, and `librarySectionOf` says whether a title is
  listed with the films or the TV shows. The library list takes `section`, `monitored` and
  `downloading`, and each `LibraryTitle` says whether it is `downloading`.
- Golden release cases can be games (`mediaType: 'game'`), and a case's source can be `invented`, a
  name written after a real naming habit (`pattern`) with no listing behind it. For a game,
  `language` audio means the game's languages, spoken or written. Additive (DEV-393).
- `Title.folder` is a title's own folder, a whole path, for a title that came with one: added from
  a folder already in the library or imported from Radarr or Sonarr. New films and episodes go in
  it in place of the folder the naming format would choose. Only films, series and anime use it
  (`keepsTitleFolder`). `library.add` takes `folder`, and `library.update` changes it, or forgets it
  with `null`. `MediaTypeModule.buildFolder`, optional, names the title's folder alone, the part
  `buildPath` starts with. Additive (DEV-425).
- `DownloadClientSettings.inContainer`: qBittorrent runs in a container, such as behind a VPN
  container, so the VPN check relies on qBittorrent's own interface list instead of looking for
  the interface on this machine. Optional, and absent means false. Additive (DEV-397).
- `genre`: a Discover row of the most popular titles in one genre, in `DiscoverRow` from a provider
  and `DiscoverSection` from the API. Additive (DEV-434).
- IGDB's answers may be kept for 24 hours only, so a game in the library stores only its IGDB id.
  `MetadataCacheReader`, with `canReadCache`: a provider's `cached(ref)` gives what it still holds
  without asking, and `getMany(refs)` several titles in as few requests as it can. The server fills
  a game's name, year, summary and cover in from these. `MediaTypeModule.prepare`, optional, fills
  in what the library doesn't store before a search (`search`) or an import (`import`), and throws a
  `PluginError` when it can't. `FakeMetadataProvider` has `getMany`, `cached` and `forget`.
  Additive.
- `push.*`: notifications for a phone or browser, over Web Push. `push.getConfig` gives the server's
  public key, `push.save` turns a browser's notifications on or changes its `PushAlert`s,
  `push.remove` turns them off and `push.test` sends one. A subscription belongs to the device that
  made it, when there is sign-in. `PushMessage` is what the service worker gets. Additive only.
