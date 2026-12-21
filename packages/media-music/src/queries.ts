import type { IndexerQuery, LibraryItem } from '@arrhub/contracts';
import type { AlbumFacts } from './album.js';
import { cleanName, musicWords, withoutBrackets } from './clean.js';

const text = (words: string): IndexerQuery => ({ mediaType: 'music', kind: 'text', text: words });

/** Words an indexer's search finds, without the punctuation few of them handle. */
const searchable = (name: string) => musicWords(name).join(' ');

/**
 * Text searches in the music categories, best first: the artist and album, the album without its
 * bracketed part, then the artist's discography, which the matcher accepts too. The album alone
 * comes last, and only without an artist, as it finds every album of that name. A disc or track
 * is searched as its whole album, as releases hold whole albums.
 */
export function buildMusicQueries(
  item: LibraryItem,
  facts: AlbumFacts | undefined,
): IndexerQuery[] {
  const album = item.title.title;
  const artist = facts?.artist;
  const plain = withoutBrackets(album);
  const queries: string[] = [];
  const add = (words: string) => {
    if (words !== '' && !queries.includes(words)) queries.push(words);
  };

  if (artist === undefined || cleanName(artist) === 'various artists') {
    add(searchable(album));
    add(searchable(plain));
  } else {
    // A self-titled album is searched by its name once.
    const both = (name: string) =>
      cleanName(name) === cleanName(artist)
        ? searchable(artist)
        : `${searchable(artist)} ${searchable(name)}`;
    add(both(album));
    add(both(plain));
    add(`${searchable(artist)} discography`);
  }
  return queries.map(text);
}
