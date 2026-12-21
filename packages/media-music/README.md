# @arrhub/media-music

Music, on the same core as films and series: the Lidarr part. An album is a `music` title whose
`externalIds.musicbrainz` is its MusicBrainz release group, and its tracks are its episodes, all
in season 1, numbered in order across its discs. The server keeps each album's artist and each
track's disc and place on it (`music_albums`, `music_tracks`) and hands them to the module through
`albums`, read at each call:

```ts
const module = createMusicModule({ metadata: musicBrainz, albums: { get: (titleId) => facts } });
```

- **Queries**: text searches in the music categories: artist and album, the album without its
  bracketed part, then the artist's discography. Without an artist, or for Various Artists, the
  album alone. A track is searched as its whole album.
- **Matching**: the album's name, with or without its bracketed part, and the artist when the
  release names one. A release from more than a year before the album is refused; a later year is
  a reissue's. The artist's discography matches when it spans the album's year. A name the parser
  couldn't split, as `Jay-Bird-Blue_Hours-WEB-2021-GRP`, matches when it holds the artist then the
  album, word for word. Every track counts as held.
- **Files**: audio only (FLAC, MP3, M4A, Opus, Ogg, APE, WavPack, WAV, AIFF, DSD, WMA). From a
  discography, only the folder named after the album. A file is placed by its numbers (`01`,
  `1-01`, `101`, a `CD2` folder), else by its title; numbers that run on across the discs place a
  track alone. Of two files of one track the larger is kept. Files the album has no track for are
  imported without one.
- **Naming**: `Artist/Album (Year)/NN - Title.ext`, and `D-NN - Title.ext` on an album of several
  discs, so the discs share a folder. Names are safe on Windows and Linux.
- **Library**: `newAlbum`, `mainEdition` (the edition whose tracks stand for the album, as the
  MusicBrainz provider chooses), `planTracks`, `albumAirDate`, `albumStatus` and `tagsOf`, for the
  server's music routes. New albums get the language preference `any`, as music has no dubs.
- **Tags**: `writeTrackTags` writes MusicBrainz's tags into FLAC (Vorbis comments) and MP3 (ID3v2.4)
  files, with the ids Picard writes. Other comments and frames, such as cover art and ReplayGain,
  are kept. The tagged copy is written beside the file and renamed over it, so a hard link to a
  download that is still seeding keeps the download's bytes. Other formats are left untagged.
  Written here rather than taken from a library, as the two formats need little code and no
  dependency.
