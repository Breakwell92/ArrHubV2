// Words about the file instead of the title, gathered from QualityParser.cs and Parser.cs in Radarr
// and Sonarr (src/NzbDrone.Core/Parser). Copyright the Radarr and Sonarr contributors, GPL-3.0.

// Only words that are not found in titles: "Web" and "Cam" are too common.
const CLEAR_TAG =
  /(?<![\p{L}\d])(?:(?:360|480|540|576|720|1080|1440|2160)[pi]|\d{3,4}x\d{3,4}|[248]k(?=[-_. \])])|uhd(?:bd|remux)?|m?blu[-_. ]?ray|hd-?dvd|(?:bd|br|dvd|web|tv|hd|cam|ts)-?rip|bd(?:mux|remux|light)|web(?:[-_. ]?dl|mux)(?:rip)?|[hps]dtv|dvd(?:scr|[-_. ]?[r59])?|(?:hr[-_. ])?ws[-_. ](?:pdtv|dsr)|dsr|remux|[xh][-_. ]?26[456]|hevc|xvid|divx|telesynch?|telecine|workprint)(?![\p{L}\d])/iu;

/** Where the words about the file start, or -1. */
export const findTag = (text: string) => text.search(CLEAR_TAG);

// Only in capitals, and only right before a clear tag: "Movie.ENG-ITA.AAC.1080p".
const UNCLEAR_TAGS =
  /(?:[-_. ([]{1,3}(?:ENG|ITA|FRE|FRA|GER|SPA|RUS|JPN|JAP|KOR|HIN|AAC|AC3|DTS|MULT[Ii]|DUAL)){1,9}[-_. ([]{0,3}$/;

/** Where the title ends in a name that has no year or episode number after it. */
export function findTitleEnd(name: string): number {
  const tag = findTag(name);
  if (tag <= 0) return name.length;
  const unclear = name.slice(0, tag).search(UNCLEAR_TAGS);
  return unclear > 0 ? unclear : tag;
}

const TAG_WORD =
  /^(?:\d+|\d{3,4}[pi]|\d{3,4}x\d{3,4}|[248]k|\d{1,2}[ -]?bits?|\d{1,2}ch|uhd|fhd|hd|hq|hdr(?:10)?(?:plus)?|sdr|dv|dovi|blu-?ray|b[dr](?:rip|remux|mux|light|iso)?|web(?:-?dl|-?rip|mux|dlrip)?|dl|rip|hd(?:tv|rip|ts|tc|cam)|[ps]dtv|tv(?:rip)?|dvd(?:rip|scr|r|[59])?|dsr|ws|remux|hybrid|cam(?:rip)?|ts|tc|r\d|scr|[xh]\.?26[456]|av1|avc|hevc|xvid|divx|mpeg-?\d?|vc-?1|10b|hi10p|dts(?:[-.]?(?:hd|x|es|ma))?|hra?|ma|x|es|truehd|atmos|e?ac-?3d?|dd[p+]?\d?|ddpa?\d|aac\d?|flac|opus|lpcm|pcm|mp[234]|mkv|avi|iso|extras|subpack|pack|full|complete|completa|proper|repack\d?|rerip\d?|internal|limited|real|retail|read|nfo|dual|multi|audio|dub(?:bed)?|e?-?subs?|multisubs?|n-z-b|\d+(?:\.\d+)?(?:[mg]b|kbps)|[se]\d+|[0-9a-f]{8}|tt\d{7,8}|amzn|nf|dsnp|hmax|atvp|hulu|pal|ntsc|final|cut|edition|sample)$/i;

/** True for a word that describes the file, so it can't be the release group. */
export const isTagWord = (word: string) => TAG_WORD.test(word);
