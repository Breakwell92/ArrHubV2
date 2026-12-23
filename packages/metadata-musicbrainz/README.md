# @arrhub/metadata-musicbrainz

Music from [MusicBrainz](https://musicbrainz.org/), as a `MetadataProvider` from `@arrhub/contracts`, with covers from the [Cover Art Archive](https://coverartarchive.org/). It needs no key.

```ts
const musicbrainz = new MusicBrainzMetadataProvider({ cache, contact: 'https://example.org/me' });

// The MetadataProvider contract: albums, by release group.
await musicbrainz.search({ mediaType: 'music', text: 'OK Computer', year: 1997 });
await musicbrainz.get({ mediaType: 'music', source: 'musicbrainz', id: releaseGroupId });
await musicbrainz.getChildren({ mediaType: 'music', source: 'musicbrainz', id: releaseGroupId });

// More than the contract holds.
await musicbrainz.searchAlbums('OK Computer'); // with the artist credit and album types
await musicbrainz.album(releaseGroupId);
await musicbrainz.coverArt(releaseGroupId);
await musicbrainz.searchTracks('karma police radiohead'); // songs, with the albums they are on
await musicbrainz.searchArtists('Radiohead');
await musicbrainz.artist(artistId);
await musicbrainz.artistAlbums(artistId, { types: ['album', 'ep'], includeSecondary: false });
await musicbrainz.releases(releaseGroupId); // its editions
await musicbrainz.release(releaseId); // one edition, with its track list
```

It answers for `music` only, and looks up MusicBrainz ids (UUIDs) only.

- **A title is an album**: a MusicBrainz release group, which collects every edition of an album, single or EP. Its `externalIds.musicbrainz` is the release group's id. `MetadataTitle` has no place for the artist, so `searchAlbums` and `album` give a `MetadataAlbum`, with the artist credit beside the title.
- **More than the contract's `MetadataProvider`**: the provider is a `MetadataMusicDescriber` too (`canDescribeMusic`), and its artists, albums, editions and tracks have the contract's types: `MetadataArtist`, `MetadataAlbum`, `MetadataAlbumEdition` and `MetadataAlbumEditionDetails`. A track has its length, number as printed and recording, and its own credit when it isn't the album's.
- **Year and date** come from the first release date. `releaseDate` is set only when MusicBrainz has the whole date.
- **Cover.** `posterUrl` is the front cover's 500 pixel copy from the Cover Art Archive. Only `get` and `album` ask for it, as search would need a request for each result.
- **getChildren** gives the tracks of the edition that stands for the album: an official one with the track count most editions have, so bonus tracks and deluxe discs are left out, then the fewest discs, then the earliest. Discs and tracks are numbered by position, so vinyl's A1 is disc 1, track 1. A hidden track in the pregap is left out. Each track has its length when MusicBrainz knows it.
- **artistAlbums** gives studio albums and EPs unless asked for more. A filter for compilations, live albums and the like matters: Radiohead have nearly 400 albums in MusicBrainz, most of them bootleg live recordings.
- **searchTracks** wants every word in the song's title or its artist's name. MusicBrainz has a recording for each take and remaster of a song, so those with the same title and artist are given as one, with the albums of all of them: the artist's own first, then EPs, singles, and compilations, 30 at most. Songs called exactly what was asked for come first, those with the most editions on top, as MusicBrainz's own order puts covers and namesakes above a known song. It asks for songs with an official release, and for any only when there are none. An album's year is that of its earliest edition in the answer, which can be later than its first.
- **discover** gives nothing: MusicBrainz has no charts or recommendations.
- Search text is lower-cased and Lucene's operators escaped, so a title like `AC/DC: Live` is searched as words.

## Rate limit and User-Agent

MusicBrainz allows [one request a second](https://musicbrainz.org/doc/MusicBrainz_API/Rate_Limiting) from each client, and asks every app to send a User-Agent naming the app, its version and a contact. The client sends `ArrHub/2.0 ( <contact> )`, where the contact is the server's `musicbrainzContact` setting, or the project's GitHub page when it isn't set. A contact with parentheses or anything but printable ASCII is refused.

Requests to MusicBrainz are at least a second apart, and so are those to the Cover Art Archive, which publishes no limit. MusicBrainz answers 503 when a client goes over its limit, and also when it is busy overall, which happens even to a client that keeps to it. After a 503 the client waits for `Retry-After`, or 1 then 2 seconds if it doesn't say, and tries twice more. Then, or when `Retry-After` is over 10 seconds, it fails with `rate_limited`.

Cached answers cost nothing. The client is per provider, so one server shares one limit.

## Caching

The provider takes a `ResponseCache`, as the other providers do. The server stores answers in the database's `cache` table, under `musicbrainz`. Cover Art Archive answers are under keys starting `caa:`. Only the fields the provider reads are kept.

| Answer                                     | Kept for |
| ------------------------------------------ | -------- |
| Searches                                   | 1 day    |
| Artists, albums, editions and track lists  | 3 days   |
| Cover art lists, including "there is none" | 7 days   |

MusicBrainz's core data is [CC0](https://musicbrainz.org/doc/About/Data_License). The Cover Art Archive's images belong to their owners; the server only points at them.

## Tests

The tests never call MusicBrainz. The fixtures were recorded from musicbrainz.org and coverartarchive.org on 21 December 2026, with a development User-Agent, and trimmed to the fields and entries the tests need:

- `search-release-groups-ok-computer`, `search-artists-radiohead`: the first three results.
- `release-group-b1392450`, `artist-a74b1b7f`, `cover-art-b1392450`: OK Computer, Radiohead and OK Computer's covers.
- `releases-b1392450`: six of OK Computer's 39 editions.
- `release-1834eae1`, `release-2629071c`: the 1997 Japanese CD and the two-CD OKNOTOK, with their tracks.
- `artist-release-groups-a74b1b7f`: seven of Radiohead's albums, studio and otherwise.
- `not-found`, `busy`: MusicBrainz's 404 and 503 bodies.

The test of paging, and a few in `map.test.ts`, build their answers in code.
