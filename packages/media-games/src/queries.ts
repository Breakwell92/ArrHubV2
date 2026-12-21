import type { GamePlatform, IndexerQuery, LibraryItem, SearchScope } from '@arrhub/contracts';
import { cleanGameTitle, withoutEdition } from './clean-title.js';

/** Other names searched after the main one, at most. */
const MAX_OTHER_TITLES = 2;

/**
 * A text search for each platform, the game's main title first, then its original title and the
 * title without its edition. Each query names its platform, so an indexer only asks the
 * categories mapped to it. Without platforms, one search across every game category.
 */
export function buildGameQueries(
  item: LibraryItem,
  scope: SearchScope,
  platforms: readonly GamePlatform[],
): IndexerQuery[] {
  if (scope.kind !== 'title') return [];
  const { title, originalTitle, alternativeTitles } = item.title;
  const names = [title];
  const seen = new Set([cleanGameTitle(title)]);
  for (const other of [withoutEdition(title), originalTitle, ...alternativeTitles]) {
    if (names.length > MAX_OTHER_TITLES) break;
    if (other === undefined) continue;
    const clean = cleanGameTitle(other);
    if (clean === '' || seen.has(clean)) continue;
    seen.add(clean);
    names.push(other);
  }
  const each = platforms.length > 0 ? platforms : [undefined];
  return names.flatMap((text) =>
    each.map((platform): IndexerQuery => ({
      mediaType: 'game',
      kind: 'text',
      text,
      ...(platform !== undefined && { platform }),
    })),
  );
}
