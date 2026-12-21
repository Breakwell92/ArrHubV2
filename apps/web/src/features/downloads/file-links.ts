import type { FileLinks, MediaFileId } from '@arrhub/contracts';
import { type MaybeRefOrGetter, toValue } from 'vue';
import { api } from '@/api';
import { useResource } from '@/stores/_base/resource';
import { isExpired } from './links';

/**
 * Signed links to one file, which play it or save it. They run out after a few hours, so
 * `renew` asks for new ones, and `fresh` does that only when needed.
 */
export const useFileLinks = (fileId: MaybeRefOrGetter<MediaFileId>) => {
  const links = useResource((signal) =>
    api.files.createLinks({ params: { fileId: toValue(fileId) }, signal }),
  );

  const renew = async (): Promise<FileLinks | undefined> => {
    await links.refresh();
    return links.error.value === undefined ? links.data.value : undefined;
  };

  const fresh = async (): Promise<FileLinks | undefined> => {
    const current = links.data.value;
    return current && !isExpired(current) ? current : renew();
  };

  return { ...links, renew, fresh };
};
