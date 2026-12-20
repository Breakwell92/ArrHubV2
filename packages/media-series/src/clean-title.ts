// Ported from CleanSeriesTitle in Parser.cs in Sonarr (src/NzbDrone.Core/Parser), develop branch.
// Copyright the Sonarr contributors, GPL-3.0.

// Small words go unless first or last, and so does everything that isn't a letter or digit.
// Unicode-aware, as .NET's \W is.
const NORMALIZE = /(?<=[^\p{L}\p{N}])(?:a|an|the|and|or|of)(?=[^\p{L}\p{N}])|[^\p{L}\p{N}]/giu;
const PERCENT = /(?<=\b\d+)%/g;

/**
 * A series title reduced to what tells shows apart: "Grey's Anatomy" and "Greys.Anatomy" match,
 * as do "Law & Order" and "Law.and.Order".
 */
export function cleanSeriesTitle(title: string): string {
  const trimmed = title.trim();
  if (/^\d+$/.test(trimmed)) return trimmed;
  return trimmed
    .replace(PERCENT, 'percent')
    .replace(NORMALIZE, '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/\p{M}/gu, '');
}
