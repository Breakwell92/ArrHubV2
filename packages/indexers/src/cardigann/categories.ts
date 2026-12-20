import {
  GamePlatformSchema,
  type GamePlatform,
  type IndexerCategory,
  type MediaType,
} from '@arrhub/contracts';
import { describeCategory } from '../torznab/categories.js';
import { DefinitionError } from './errors.js';

// The standard Newznab categories by the names definitions use, from Prowlarr's
// NewznabStandardCategory.cs (GPL-3.0).
const standard: Readonly<Record<string, number>> = {
  Console: 1000,
  'Console/NDS': 1010,
  'Console/PSP': 1020,
  'Console/Wii': 1030,
  'Console/XBox': 1040,
  'Console/XBox 360': 1050,
  'Console/Wiiware': 1060,
  'Console/XBox 360 DLC': 1070,
  'Console/PS3': 1080,
  'Console/Other': 1090,
  'Console/3DS': 1110,
  'Console/PS Vita': 1120,
  'Console/WiiU': 1130,
  'Console/XBox One': 1140,
  'Console/PS4': 1180,
  Movies: 2000,
  'Movies/Foreign': 2010,
  'Movies/Other': 2020,
  'Movies/SD': 2030,
  'Movies/HD': 2040,
  'Movies/UHD': 2045,
  'Movies/BluRay': 2050,
  'Movies/3D': 2060,
  'Movies/DVD': 2070,
  'Movies/WEB-DL': 2080,
  'Movies/x265': 2090,
  Audio: 3000,
  'Audio/MP3': 3010,
  'Audio/Video': 3020,
  'Audio/Audiobook': 3030,
  'Audio/Lossless': 3040,
  'Audio/Other': 3050,
  'Audio/Foreign': 3060,
  PC: 4000,
  'PC/0day': 4010,
  'PC/ISO': 4020,
  'PC/Mac': 4030,
  'PC/Mobile-Other': 4040,
  'PC/Games': 4050,
  'PC/Mobile-iOS': 4060,
  'PC/Mobile-Android': 4070,
  TV: 5000,
  'TV/WEB-DL': 5010,
  'TV/Foreign': 5020,
  'TV/SD': 5030,
  'TV/HD': 5040,
  'TV/UHD': 5045,
  'TV/Other': 5050,
  'TV/Sport': 5060,
  'TV/Anime': 5070,
  'TV/Documentary': 5080,
  'TV/x265': 5090,
  XXX: 6000,
  'XXX/DVD': 6010,
  'XXX/WMV': 6020,
  'XXX/XviD': 6030,
  'XXX/x264': 6040,
  'XXX/UHD': 6045,
  'XXX/Pack': 6050,
  'XXX/ImageSet': 6060,
  'XXX/Other': 6070,
  'XXX/SD': 6080,
  'XXX/WEB-DL': 6090,
  Books: 7000,
  'Books/Mags': 7010,
  'Books/EBook': 7020,
  'Books/Comics': 7030,
  'Books/Technical': 7040,
  'Books/Other': 7050,
  'Books/Foreign': 7060,
  Other: 8000,
  'Other/Misc': 8010,
  'Other/Hashed': 8020,
};

/** A category mapping as a definition writes it. `platforms` is ArrHub's own. */
export interface CategoryMapping {
  id: string;
  cat: string;
  desc?: string | undefined;
  platforms?: readonly string[] | undefined;
}

/** One of the site's categories: its own id, the number ArrHub knows it by, and its uses. */
export interface SiteCategory {
  siteId: string;
  category: IndexerCategory;
}

/**
 * The site's categories, one for each id however often it is mapped. A whole-number id is used as
 * it is. Others, such as Nyaa's `1_2`, get a number from a hash of the id, so it stays the same
 * when the definition changes.
 */
export function readCategories(mappings: readonly CategoryMapping[]): SiteCategory[] {
  const byId = new Map<
    string,
    { name: string; mediaTypes: Set<MediaType>; platforms: Set<GamePlatform> }
  >();
  for (const { id, cat, desc, platforms } of mappings) {
    const number = standard[cat];
    if (number === undefined) throw new DefinitionError(`the category ${cat} is not a known one`);
    const described = describeCategory(number, cat);
    const entry = byId.get(id) ?? {
      name: desc ?? cat,
      mediaTypes: new Set(),
      platforms: new Set(),
    };
    for (const mediaType of described.mediaTypes) entry.mediaTypes.add(mediaType);
    // The standard categories have no Switch or PS2, so a definition can name the platforms.
    const own = platforms?.map((platform) => {
      const parsed = GamePlatformSchema.safeParse(platform);
      if (!parsed.success) throw new DefinitionError(`${platform} is not a game platform`);
      return parsed.data;
    });
    if (own) entry.mediaTypes.add('game');
    for (const platform of own ?? described.platforms) entry.platforms.add(platform);
    byId.set(id, entry);
  }

  const numbers = new Set<number>();
  return [...byId].map(([siteId, { name, mediaTypes, platforms }]) => {
    const id = /^\d{1,9}$/.test(siteId) ? Number(siteId) : hashId(siteId);
    if (numbers.has(id)) throw new DefinitionError(`two categories have the number ${String(id)}`);
    numbers.add(id);
    return {
      siteId,
      category: { id, name, mediaTypes: [...mediaTypes], platforms: [...platforms] },
    };
  });
}

/** FNV-1a, from 1,000,000,000 up, clear of the numbers sites use. */
function hashId(text: string): number {
  let hash = 0x811c9dc5;
  for (const char of text) {
    hash ^= char.codePointAt(0) ?? 0;
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return 1_000_000_000 + (hash % 1_000_000_000);
}
