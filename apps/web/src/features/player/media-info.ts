import type { MediaFileId, MediaInfo } from '@arrhub/contracts';
import { ApiError } from '@arrhub/contracts/client';
import { computed, type MaybeRefOrGetter, toValue } from 'vue';
import { api } from '@/api';
import { useResource } from '@/stores/_base/resource';

export type MediaInfoState =
  | { kind: 'loading' }
  | { kind: 'ready'; info: MediaInfo }
  /** 503: ffprobe isn't installed on the server. The file may still play. */
  | { kind: 'no-ffprobe' }
  /** 422: ffprobe couldn't read the file. It may be damaged. */
  | { kind: 'unreadable' }
  | { kind: 'failed' };

/** What is inside a file, and whether a browser can play it, as the server's ffprobe reads it. */
export const useMediaInfo = (fileId: MaybeRefOrGetter<MediaFileId>) => {
  const resource = useResource((signal) =>
    api.files.info({ params: { fileId: toValue(fileId) }, signal }),
  );
  const state = computed((): MediaInfoState => {
    const info = resource.data.value;
    if (info) return { kind: 'ready', info };
    const error = resource.error.value;
    if (error === undefined || resource.loading.value) return { kind: 'loading' };
    if (error instanceof ApiError && error.status === 503) return { kind: 'no-ffprobe' };
    if (error instanceof ApiError && error.status === 422) return { kind: 'unreadable' };
    return { kind: 'failed' };
  });
  return { state, refresh: resource.refresh };
};
