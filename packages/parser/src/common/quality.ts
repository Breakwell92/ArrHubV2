// Ported from QualityParser.cs in Radarr and Sonarr (src/NzbDrone.Core/Parser).
// Copyright the Radarr and Sonarr contributors, GPL-3.0.
import type { ParsedRelease } from '@arrhub/contracts';

export type ParsedQuality = Pick<
  ParsedRelease,
  'quality' | 'resolution' | 'source' | 'codec' | 'proper' | 'repack'
>;

type Source =
  | 'bluray'
  | 'rip'
  | 'webdl'
  | 'webrip'
  | 'hdtv'
  | 'tv'
  | 'dvdr'
  | 'dvd'
  | 'regional'
  | 'screener'
  | 'telesync'
  | 'telecine'
  | 'cam'
  | 'workprint';

const word = (pattern: string, flags = 'gi') =>
  new RegExp(`(?<![\\p{L}\\d])(?:${pattern})(?![\\p{L}\\d])`, `${flags}u`);

const SOURCES: readonly (readonly [Source, RegExp])[] = [
  ['bluray', word('M?Blu[-_. ]?Ray(?:720p|1080p|2160p)?|HD[-_. ]?DVD|BD(?:Mux|ISO|25|50|66|100)?')],
  ['bluray', word('UHD2?BD|(?:BD|UHD)[-_. ]?Remux|BR[-_. ]?DISK|BD(?:720|1080|2160)p?')],
  ['rip', word('(?:UHD)?B[DR]Rip|BDLight|HD[-_. ]?DVDRip')],
  ['webdl', word('WEB[-_. ]?DL(?:mux)?|(?:Amazon|iTunes|Maxdome|Netflix|HBOMax|Disney|Web)U?HD')],
  // A bare WEB needs a word about the file beside it, because titles use it too.
  [
    'webdl',
    word('WEB(?=[-_. ](?:[xh][-_. ]?26[456]|AVC|HEVC|AV1|E?AC-?3|DDP?|AAC|DV|HDR|\\d{3,4}p))'),
  ],
  ['webdl', word('(?:\\d{3,4}p|AMZN|ATVP|NF|DP|DSNP|HMAX|HULU|Hybrid)[-_. ]WEB(?![-_. ]?Rip)')],
  ['webdl', word('WEB$|(?<=[[(/]\\s?)WEB(?=[\\s\\])/])', 'g')],
  ['webrip', word('WEB[-_. ]?Rip|WEBMux|WEB[-_. ]?DL[-_. ]?Rip')],
  ['hdtv', word('HD[-_. ]?TV')],
  ['tv', word('WS[-_. ]DSR|DSR|[PS]DTV|SD[-_. ]TV|TVRip')],
  ['dvd', word('DVD(?![-_. ]?R(?:ip)?(?![a-z]))|DVD[-_. ]?Rip|xvidvd')],
];

const FILM_SOURCES: typeof SOURCES = [
  ...SOURCES,
  ['dvdr', word('(?:\\dx)?M?DVD-?[R59]')],
  ['regional', word('R\\d|REGIONAL')],
  ['screener', word('(?:DVD)?SCR(?:EENER)?')],
  ['telesync', word('TS|TELESYNCH?|HD-?TS|PDVD|(?:HD)?TSRip')],
  ['telecine', word('TC|TELECINE|HD-?TC')],
  ['cam', word('(?:NEW|HQ|HD-?)?CAM(?:Rip)?')],
  ['workprint', word('WORKPRINT|WP')],
];
const SERIES_SOURCES: typeof SOURCES = [
  ...SOURCES,
  ['dvd', word('(?:\\dx)?M?DVD-?[R59]|NTSC|PAL')],
];

const RESOLUTIONS: readonly (readonly [number, RegExp])[] = [
  [360, word('360p', 'i')],
  [480, word('480[pi]|640x480|848x480', 'i')],
  [540, word('540p', 'i')],
  [576, word('576[pi]', 'i')],
  [720, word('(?:blu-?ray|bd)?720p|1280x720|960p', 'i')],
  [1080, word('(?:blu-?ray|bd)?1080[pi]|1920x1080|1440p|FHD|4kto1080p', 'i')],
  [2160, word('(?:blu-?ray|bd|(?:UHD)?Remux)?2160p|3840x2160', 'i')],
];
// Only when no other resolution is given: UHD discs are also the source of smaller copies.
const ULTRA_HD = word(
  'UHD|UHD(?:BD|Remux)|4k(?=[-_. ](?:UHD|HEVC|BD|HDR|H\\.?26[56]))|(?<=(?:UHD|HEVC|BD|H\\.?26[56]|\\[)[-_. ]?)4k',
  'i',
);

// Named as ffprobe names them, so that a file's codec can be compared with its release name.
const CODECS: readonly (readonly [string, RegExp])[] = [
  ['vvc', word('[xh][-_. ]?266|VVC', 'i')],
  ['av1', word('AV1', 'i')],
  ['hevc', word('[xh][-_. ]?265|HEVC', 'i')],
  ['h264', word('[xh][-_. ]?264|AVC', 'i')],
  ['xvid', word('X-?vid(?:HD)?', 'i')],
  ['divx', word('DivX', 'i')],
  ['vc1', word('VC[-_. ]?1', 'i')],
  ['mpeg2', word('MPEG[-_. ]?2', 'i')],
];

const REMUX = word('(?:(?:BD|UHD)[-_. ]?)?Remux(?:2160p|1080p)?', 'i');
const RAW_HD = word('Raw[-_. ]?HD', 'i');
const PROPER = word('proper', 'i');
const REPACK = word('(?:repack|rerip)\\d?', 'i');
const HIGH_DEFINITION_TV = word('HR[-_. ]WS', 'i');

const ENCODED = word(
  '(?<!HD[-_. ]?)DVD|BDRip|720p|MKV|XviD|WMV|(?:BD|UHD)?REMUX|[xh][-_. ]?26[456]|1080p(?=.*HEVC)|German(?=.*[^\\p{L}\\d][DM]L)',
  'i',
);
const DISC_VIDEO = word('AVC|HEVC|VC[-_. ]?1|MVC|MPEG[-_. ]?2|BDMV|ISO', 'i');
const WHOLE_DISC = word(
  'COMPLETE|Dis[ck]|3D[-_. ]?BD|BR[-_. ]?DISK|Full[-_. ]?Blu[-_. ]?ray|(?:BD|UHD)[-_. ]?(?:25|50|66|100|ISO)',
  'i',
);

/**
 * Reads the words about the file. `kind` matters because only films come as cinema recordings and
 * whole discs: in a series, "COMPLETE" is about the season.
 */
export function parseQuality(text: string, kind: 'film' | 'series'): ParsedQuality {
  const source = findSource(text, kind === 'film' ? FILM_SOURCES : SERIES_SOURCES);
  const codec = CODECS.find(([, pattern]) => pattern.test(text))?.[0];
  const resolution =
    RESOLUTIONS.find(([, pattern]) => pattern.test(text))?.[0] ??
    (ULTRA_HD.test(text) ? 2160 : undefined);
  const rules = {
    text,
    source,
    codec,
    resolution,
    remux: REMUX.test(text),
    disc: kind === 'film' && isDisc(text),
  };
  const quality = nameQuality(rules);
  const sourceName = quality?.startsWith('Remux-') ? 'Remux' : nameSource(source);

  return {
    ...(quality !== undefined && { quality }),
    ...(resolution !== undefined && { resolution }),
    ...(sourceName !== undefined && { source: sourceName }),
    ...(codec !== undefined && { codec }),
    proper: PROPER.test(text),
    repack: REPACK.test(text),
  };
}

/** The last one wins: an earlier one can be a word of the title. */
function findSource(text: string, sources: typeof SOURCES): Source | undefined {
  let found: Source | undefined;
  let position = -1;
  for (const [source, pattern] of sources) {
    for (const match of text.matchAll(pattern)) {
      if (match.index < position) continue;
      position = match.index;
      found = source;
    }
  }
  return found;
}

const isDisc = (text: string) =>
  !ENCODED.test(text) && (DISC_VIDEO.test(text) || WHOLE_DISC.test(text));

interface QualityRules {
  text: string;
  source: Source | undefined;
  codec: string | undefined;
  resolution: number | undefined;
  remux: boolean;
  disc: boolean;
}

function nameQuality({ text, source, codec, resolution, remux, disc }: QualityRules) {
  if (RAW_HD.test(text)) return 'Raw-HD';
  // Qualities have no 360p or 540p.
  const size = resolution === 360 || resolution === 540 ? 480 : resolution;

  switch (source) {
    case 'bluray':
      if (disc) return 'BR-DISK';
      if (codec === 'xvid' || codec === 'divx') return 'Bluray-480p';
      return nameBluray(size ?? (remux ? 1080 : 720), remux);
    case 'rip':
      return nameBluray(size ?? 480, false);
    case 'webdl':
      return `WEBDL-${String(size ?? 480)}p`;
    case 'webrip':
      return `WEBRip-${String(size ?? 480)}p`;
    case 'hdtv':
      if (codec === 'mpeg2') return 'Raw-HD';
      return nameTv(size);
    case 'tv':
      return nameTv(size ?? (HIGH_DEFINITION_TV.test(text) ? 720 : undefined));
    case 'dvd':
      return 'DVD';
    case 'dvdr':
      return 'DVD-R';
    case 'regional':
      return 'REGIONAL';
    case 'screener':
      return 'DVDSCR';
    case 'telesync':
      return 'TELESYNC';
    case 'telecine':
      return 'TELECINE';
    case 'cam':
      return 'CAM';
    case 'workprint':
      return 'WORKPRINT';
    case undefined:
      if (remux) return nameBluray(size ?? 1080, true);
      // Radarr and Sonarr assume TV when nothing else is said.
      return size === undefined ? undefined : nameTv(size);
  }
}

const nameBluray = (size: number, remux: boolean) =>
  remux && size >= 1080 ? `Remux-${String(size)}p` : `Bluray-${String(size)}p`;

const nameTv = (size: number | undefined) =>
  size === undefined || size < 720 ? 'SDTV' : `HDTV-${String(size)}p`;

function nameSource(source: Source | undefined): string | undefined {
  switch (source) {
    case 'bluray':
    case 'rip':
      return 'BluRay';
    case 'webdl':
      return 'WEB-DL';
    case 'webrip':
      return 'WEBRip';
    case 'hdtv':
    case 'tv':
      return 'TV';
    case 'dvd':
    case 'dvdr':
    case 'regional':
    case 'screener':
      return 'DVD';
    case 'telesync':
      return 'TELESYNC';
    case 'telecine':
      return 'TELECINE';
    case 'cam':
      return 'CAM';
    case 'workprint':
      return 'WORKPRINT';
    case undefined:
      return undefined;
  }
}
