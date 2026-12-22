import type { MediaFile } from '@arrhub/contracts';

/** Files with only their names, as where they are on the server is no business of a member's. */
const hidePaths = (files: readonly MediaFile[]): MediaFile[] =>
  files.map((file) => ({ ...file, path: file.path.split(/[\\/]/).at(-1) ?? '' }));

interface Kept {
  rootFolder?: string | undefined;
  folder?: string | undefined;
  files?: MediaFile[];
}

/** A title or artist without where the server keeps it. */
export const hideFolders = <T extends Kept>(kept: T): T => {
  const shown = { ...kept, ...(kept.files && { files: hidePaths(kept.files) }) };
  delete shown.rootFolder;
  delete shown.folder;
  return shown;
};
