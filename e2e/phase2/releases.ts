// What the phase 2 stack holds: one anime with four episodes, and releases that test the language
// engine. Everything is made up: no name, number or page comes from TMDB, AniList or a real site.
import type { StackRelease } from '../src/stack.js';
import type { SiteCategory } from '../src/indexer.js';

/**
 * Stored as the title's overview, which is metadata. Neither a model nor an MCP answer may ever
 * see it, so the tests look for it in everything the fake AI is sent and every MCP answer.
 */
export const metadataCanary = 'METADATA-CANARY-7f3a: an overview that must never reach a model';

export const anime = {
  title: 'Kumo Relay',
  year: 2025,
  runtimeMinutes: 24,
  // Made up, and never looked up: the stack has no TMDB key, and AniList is only asked about an
  // anime with an AniList id.
  externalIds: { anidb: '99911' },
  episodes: [
    { number: 1, title: 'Cloud Station', airDate: '2025-04-04' },
    { number: 2, title: 'Second Leg', airDate: '2025-04-11' },
    { number: 3, title: 'Headwind', airDate: '2025-04-18' },
    { number: 4, title: 'Last Baton', airDate: '2025-04-25' },
  ],
} as const;

/** Nyaa's own category for subtitled anime, as Prowlarr lists it beside the standard ones. */
export const englishTranslated: SiteCategory = { id: 100002, name: 'Anime - English-translated' };

const animeCategory = 5070;
const mib = 1024 ** 2;

/** A details page with a MediaInfo dump, as Nyaa shows one. */
const mediaInfoPage = (audio: string, subtitles: string) => `<!DOCTYPE html>
<html><body><div class="panel-body" id="torrent-description"><pre>
General
Format : Matroska

Video
Format : AVC

Audio
Format : AAC
Language : ${audio}

Text
Format : UTF-8
Language : ${subtitles}
</pre></div></body></html>
`;

/** A details page where the uploader names the tracks, as most do. */
const labelledPage = (lines: readonly string[]) => `<!DOCTYPE html>
<html><body><div class="panel-body" id="torrent-description">
${lines.map((line) => `<p>${line}</p>`).join('\n')}
</div></body></html>
`;

/** What the language engine should make of a release, by the title's "English preferred". */
export interface Expected {
  /** From the name and the indexer, before anything is downloaded. */
  search: { action: 'grab' | 'hold' | 'skip'; match: 'match' | 'fallback' | 'no_match' };
  /** From the downloaded file's tracks. */
  file: { match: 'match' | 'fallback' | 'no_match' };
}

export interface Phase2Release extends StackRelease {
  /** Which episode it holds. */
  episode: number;
  expected: Expected;
}

const release = (
  episode: number,
  releaseName: string,
  rest: Omit<Phase2Release, 'mediaType' | 'releaseName' | 'category' | 'listedBytes' | 'episode'>,
): Phase2Release => ({
  mediaType: 'anime',
  releaseName,
  category: animeCategory,
  listedBytes: 400 * mib,
  episode,
  ...rest,
});

const englishPage = labelledPage(['Audio: English', 'Video: 1080p WEB']);
const subtitledPage = labelledPage(['Audio: Japanese', 'Subtitles: English']);

export const releases = {
  /**
   * The trap: named Dual-Audio, but its details page and its file have Japanese audio only. The
   * name alone would say Japanese and English; the details page disagrees, so it is unsure.
   */
  dualAudioTrap: release(1, '[KumoSubs] Kumo Relay - 01 (WEB 1080p x264 AAC) [Dual-Audio]', {
    seeders: 200,
    details: mediaInfoPage('Japanese', 'English'),
    tracks: { audio: ['jpn'], subtitles: ['eng'] },
    expected: { search: { action: 'hold', match: 'fallback' }, file: { match: 'fallback' } },
  }),
  /** Subtitles only, filed as English-translated: the fallback for "English preferred". */
  subsOnly: release(1, '[KumoSubs] Kumo Relay - 01 (WEB 1080p x264 AAC) [English-translated]', {
    extraCategories: [englishTranslated.id],
    seeders: 120,
    details: subtitledPage,
    tracks: { audio: ['jpn'], subtitles: ['eng'] },
    expected: { search: { action: 'grab', match: 'fallback' }, file: { match: 'fallback' } },
  }),
  /** The real English dub, with the fewest seeders, so only the language puts it first. */
  dub: release(1, '[RelayDub] Kumo Relay - 01 (WEB 1080p x264 AAC) [English Dub]', {
    seeders: 12,
    details: englishPage,
    expected: { search: { action: 'grab', match: 'match' }, file: { match: 'match' } },
  }),

  /** Says English dub, name and page alike, but the file is Japanese only: stage 5 catches it. */
  mislabelled: release(2, '[HoshiDub] Kumo Relay - 02 (WEB 1080p x264 AAC) [English Dub]', {
    seeders: 150,
    details: englishPage,
    tracks: { audio: ['jpn'] },
    expected: { search: { action: 'grab', match: 'match' }, file: { match: 'no_match' } },
  }),
  /** The replacement once the mislabelled one is blocklisted. */
  replacement: release(2, '[SoraDub] Kumo Relay - 02 (WEB 1080p x264 AAC) [English Dub]', {
    seeders: 8,
    details: englishPage,
    expected: { search: { action: 'grab', match: 'match' }, file: { match: 'match' } },
  }),

  /** With the AI switched off: the shortlist waits, or the top one is auto-picked. */
  dubWithoutAi: release(3, '[RelayDub] Kumo Relay - 03 (WEB 1080p x264 AAC) [English Dub]', {
    seeders: 30,
    details: englishPage,
    expected: { search: { action: 'grab', match: 'match' }, file: { match: 'match' } },
  }),
  subsOnlyWithoutAi: release(
    3,
    '[KumoSubs] Kumo Relay - 03 (WEB 1080p x264 AAC) [English-translated]',
    {
      extraCategories: [englishTranslated.id],
      seeders: 90,
      details: subtitledPage,
      tracks: { audio: ['jpn'], subtitles: ['eng'] },
      expected: { search: { action: 'grab', match: 'fallback' }, file: { match: 'fallback' } },
    },
  ),

  /** Grabbed through MCP: a fallback, so grab_release asks even under "grab when confident". */
  subsOnlyOverMcp: release(
    4,
    '[KumoSubs] Kumo Relay - 04 (WEB 1080p x264 AAC) [English-translated]',
    {
      extraCategories: [englishTranslated.id],
      seeders: 40,
      details: subtitledPage,
      tracks: { audio: ['jpn'], subtitles: ['eng'] },
      expected: { search: { action: 'grab', match: 'fallback' }, file: { match: 'fallback' } },
    },
  ),
} satisfies Record<string, Phase2Release>;

export type ReleaseKey = keyof typeof releases;
