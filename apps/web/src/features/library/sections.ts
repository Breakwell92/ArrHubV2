import type { LibrarySection } from '@arrhub/contracts';
import { ClapperboardIcon, TvIcon } from '@lucide/vue';
import type { Component } from 'vue';
import type { LibraryMediaType } from './format';

export interface MediaSection {
  id: LibrarySection;
  /** The screen's heading, and its entry in the navigation. */
  label: string;
  icon: Component;
  path: string;
  /** What the filter box counts, such as "Filter 128 films…". */
  nouns: { one: string; many: string };
  addLabel: string;
  /** What to type when adding one. */
  addHint: string;
  /** What the empty library suggests. */
  emptyHint: string;
  /** The types looked up when adding one. An anime can be a film or a series. */
  mediaTypes: readonly LibraryMediaType[];
}

/**
 * The parts of the library, each with its own screen and navigation entry, in order. Routes,
 * navigation and stores are all made from this list. A new one also needs its id in the contract's
 * `LibrarySectionSchema`, and `librarySectionOf` to say what belongs in it.
 */
export const mediaSections: readonly MediaSection[] = [
  {
    id: 'films',
    label: 'Films',
    icon: ClapperboardIcon,
    path: '/films',
    nouns: { one: 'film', many: 'films' },
    addLabel: 'Add a film',
    addHint: 'Film or anime film',
    emptyHint: 'Add a film or an anime film to start.',
    mediaTypes: ['film', 'anime'],
  },
  {
    id: 'tv',
    label: 'TV shows',
    icon: TvIcon,
    path: '/tv',
    nouns: { one: 'show', many: 'shows' },
    addLabel: 'Add a TV show',
    addHint: 'Series or anime',
    emptyHint: 'Add a series or an anime to start.',
    mediaTypes: ['series', 'anime'],
  },
];

export const sectionById = (id: LibrarySection): MediaSection => {
  const found = mediaSections.find((section) => section.id === id);
  if (!found) throw new Error(`There is no ${id} section`);
  return found;
};

/** The section an address in the app belongs to, such as /films?q=dune. */
export const sectionAt = (address: unknown): MediaSection | undefined => {
  if (typeof address !== 'string') return undefined;
  const [first] = address.slice(1).split(/[/?#]/);
  return mediaSections.find(({ path }) => path === `/${first ?? ''}`);
};
