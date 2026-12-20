import type { ParsedRelease } from '../domain/index.js';

export interface ReleaseParser {
  /** Pure, and never throws: a name it can't read comes back with little more than `rawTitle`. */
  parse(releaseName: string): ParsedRelease;
}
