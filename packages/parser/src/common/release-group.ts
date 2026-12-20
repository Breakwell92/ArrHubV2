// Ported from ReleaseGroupParser.cs in Radarr and Sonarr (src/NzbDrone.Core/Parser).
// Copyright the Radarr and Sonarr contributors, GPL-3.0.
import { isLanguageWord } from './language.js';
import { findTag, isTagWord } from './tags.js';

const AFTER_THE_GROUP =
  /(?:\.mkv)?(?:-(?:RP|1|NZBGeek|\[N-Z-B\]|Obfuscated|Obfuscation|Scrambled|sample|Pre|postbot|xpost|Rakuv[a-z0-9]{0,20}|WhiteRev|BUYMORE|AsRequested|AlternativeToRequested|GEROV|Z0iDS3N|Chamele0n|4P|4Planet|AlteZachen|RePACKPOST)){1,5}$/i;

// Groups that don't write "-Group". These names are safe anywhere after the title.
const KNOWN_ANYWHERE =
  /(?<![\p{L}\d])(?:KRaLiMaRKo|E\.N\.D|D-Z0N3|Koten_Gars|BluDragon|ZØNEHD|HQMUX|VARYG|YIFY|YTS(?:\.(?:MX|LT|AG))?|TMd|Eml HDTeam|LMain|DarQ|BEN[_. ]THE[_. ]MEN|TAoE|QxR|126811|Fight-BB|KCRT|Vialle)(?![\p{L}\d])/giu;
// These are ordinary words, so they count only as the last word in brackets.
const KNOWN_IN_BRACKETS =
  /(?<=[._ [])(?:Silence|afm72|Panda|Ghost|MONOLITH|Tigole|Joy|ImE|UTR|t3nzin|Anime Time|Project Angel|Hakata Ramen|HONE|GiLG|Vyndros|SEV|Garshasp|Kappa|Natty|RCVR|SAMPA|YOGI|r00t|EDGE2020|RZeroX|FreetheFish|Anna|Bandi|Qman|theincognito|HDO|DusIctv|DHD|CtrlHD|ADC|XZVN|RH|Kametsu|Celdra)(?=[\])])/gi;

const LEADING_GROUP = /^\[(?!\s)([^\]]{1,60})(?<!\s)\]/;
// "от" is how Russian trackers write "by".
const BY_GROUP = /\s(?:от|by)\s([^|\])]{1,60}?)\s*(?:\||\]|$)/iu;
const BRACKETED_GROUP = /[-._ ]\[([\p{L}\d]+)\]$/u;
const DASH_GROUP = /-\s?([\p{L}\d]+)(?:[_. ]([\p{L}\d]+))?[\])]?$/u;
const LAST_WORD = /(?:^|\s)(\S+)\s([\p{L}\d]{3,})$/u;

/**
 * Finds the release group in `text`, the part of a name after its title. `bareWord` also accepts a
 * last word without a dash, as in "x265 5.1 BONE".
 */
export function parseReleaseGroup(
  name: string,
  text: string,
  { bareWord = false } = {},
): string | undefined {
  const leading = LEADING_GROUP.exec(name)?.[1];
  if (leading !== undefined && !isDescription(leading)) return leading;

  const tail = text.trim().replace(AFTER_THE_GROUP, '');
  const known =
    [...tail.matchAll(KNOWN_ANYWHERE)].at(-1)?.[0] ??
    [...tail.matchAll(KNOWN_IN_BRACKETS)].at(-1)?.[0];
  if (known !== undefined) return known;

  const by = BY_GROUP.exec(tail)?.[1];
  if (by !== undefined) return by;

  const bracketed = BRACKETED_GROUP.exec(tail)?.[1];
  if (bracketed !== undefined && !isDescription(bracketed)) return bracketed;

  const tagged = findTag(tail) !== -1;
  const dash = DASH_GROUP.exec(tail);
  // In a name with spaces and no tags, a dash comes before an episode title.
  if (dash?.[1] !== undefined && (tagged || !/\s/.test(tail))) {
    const [, group, after] = dash;
    if (!isDescription(group) && (after === undefined || isLanguageWord(after))) {
      const first = /-([\p{L}\d]+)$/u.exec(tail.slice(0, dash.index))?.[1];
      const twoParts =
        first !== undefined && !isDescription(first) && dash[0].startsWith(`-${group}`);
      return twoParts ? `${first}-${group}` : group;
    }
  }

  if (!bareWord || !tagged) return undefined;
  const last = LAST_WORD.exec(tail);
  if (last?.[1] === undefined || last[2] === undefined || isDescription(last[2])) return undefined;
  const before = last[1].split(/[-.]/).at(-1) ?? '';
  return isTagWord(before) && !/^\d{4}$/.test(before) ? last[2] : undefined;
}

const isDescription = (word: string) =>
  word.split(/[\s.,_]+/).every((part) => isTagWord(part) || isLanguageWord(part));

/** Blanks out the group, so that its letters aren't read as a source or a language. */
export function withoutGroup(text: string, group: string | undefined): string {
  const index = group === undefined ? -1 : text.lastIndexOf(group);
  if (group === undefined || index === -1) return text;
  return `${text.slice(0, index)} ${text.slice(index + group.length)}`;
}
