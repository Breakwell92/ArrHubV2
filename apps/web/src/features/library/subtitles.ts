import type { FileSubtitles, TitleId } from '@arrhub/contracts';
import { type MaybeRefOrGetter, toValue } from 'vue';
import { api } from '@/api';
import { useResource } from '@/stores/_base/resource';
import { formatDate } from './format';

/** What a file's subtitles come to, in a line. Undefined when there is nothing to say. */
export const subtitleSummary = (entry: FileSubtitles): string | undefined => {
  const { search } = entry;
  switch (search?.status) {
    case 'saved':
      return `English subtitles saved: ${search.fileName ?? 'beside the file'}`;
    case 'present':
      return 'This file already has English subtitles';
    case 'not_found':
      return search.nextAttemptAt
        ? `No English subtitles found yet. ArrHub looks again on ${formatDate(search.nextAttemptAt)}`
        : 'No English subtitles found';
    case 'failed':
      return search.message ?? "The subtitle search didn't finish";
    case undefined:
      break;
  }
  if (entry.english === 'beside') return 'English subtitles beside the file';
  if (entry.english === 'inside') return 'English subtitles in the file';
  return entry.needed ? 'Needs English subtitles' : undefined;
};

/** The subtitles of a title's files, and whether subtitles can be searched for at all. */
export const useTitleSubtitles = (titleId: MaybeRefOrGetter<TitleId>) => {
  const resource = useResource(
    (signal) => api.subtitles.getTitle({ params: { titleId: toValue(titleId) }, signal }),
    { refetchOn: ['import_done'] },
  );

  /** Puts in a file's subtitles as a search answered with them. */
  const replace = (entry: FileSubtitles) => {
    const current = resource.data.value;
    if (!current) return;
    resource.set({
      ...current,
      files: current.files.map((file) => (file.fileId === entry.fileId ? entry : file)),
    });
  };

  return { ...resource, replace };
};
