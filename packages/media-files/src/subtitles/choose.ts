import type { SubtitleResult } from './client.js';

/** The subtitle to download, and the one file of it to fetch. */
export interface ChosenSubtitle {
  subtitleId: string;
  fileId: number;
  hearingImpaired: boolean;
  /** Whether it was made for this exact file, by its hash. */
  hashMatch: boolean;
  release?: string;
}

const isEnglish = (language: string | null | undefined) =>
  language?.toLowerCase().split(/[-_]/)[0] === 'en';

/**
 * The best English subtitle of the results, or undefined when none will do. Machine and AI
 * translations, foreign-parts-only subtitles and multi-part (CD1, CD2) subtitles are left out.
 * Then a subtitle made for this file's hash comes first, then one from a trusted uploader, then
 * one without hearing-impaired notes, then the most downloaded.
 */
export const chooseSubtitle = (results: readonly SubtitleResult[]): ChosenSubtitle | undefined => {
  const usable = results.filter(({ attributes: a }) => {
    if (!isEnglish(a.language)) return false;
    if (a.machine_translated === true || a.ai_translated === true) return false;
    if (a.foreign_parts_only === true) return false;
    return a.files.length === 1;
  });
  const score = ({ attributes: a }: SubtitleResult) => [
    a.moviehash_match === true ? 1 : 0,
    a.from_trusted === true ? 1 : 0,
    a.hearing_impaired === true ? 0 : 1,
    a.download_count ?? 0,
  ];
  const [best] = usable.sort((left, right) => {
    const a = score(left);
    const b = score(right);
    for (let index = 0; index < a.length; index += 1) {
      const difference = (b[index] ?? 0) - (a[index] ?? 0);
      if (difference !== 0) return difference;
    }
    return 0;
  });
  const file = best?.attributes.files[0];
  if (!best || !file) return undefined;
  return {
    subtitleId: best.id,
    fileId: file.file_id,
    hearingImpaired: best.attributes.hearing_impaired === true,
    hashMatch: best.attributes.moviehash_match === true,
    ...(best.attributes.release && { release: best.attributes.release }),
  };
};
