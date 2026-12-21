import type { LibrarySection } from '@arrhub/contracts';
import { shallowRef } from 'vue';

/**
 * The section of the title whose page is open, for the navigation. A title's address doesn't say
 * whether it is a film, so its page sets this once it knows.
 */
export const openTitleSection = shallowRef<LibrarySection>();
