import type { MediaFileId } from '@arrhub/contracts';
import { type MaybeRefOrGetter, onScopeDispose, shallowRef, toValue, watch } from 'vue';
import { api } from '@/api';
import { languageName } from './tracks';

/** A subtitle file beside the video, ready for a `<track>`. */
export interface SidecarTrack {
  fileName: string;
  /** Such as "English · Subtitle file". */
  label: string;
  language?: string;
  /** A blob URL of the WebVTT. */
  src: string;
}

const sidecarLabel = (language: string | undefined, hearingImpaired: boolean, forced: boolean) =>
  [
    languageName(language) ?? 'Unknown language',
    'Subtitle file',
    hearingImpaired ? 'SDH' : undefined,
    forced ? 'Forced' : undefined,
  ]
    .filter((part) => part !== undefined)
    .join(' · ');

/**
 * The SRT and WebVTT subtitles beside a file, such as those ArrHub found on OpenSubtitles. Each is
 * fetched as WebVTT with the device token and given to the video as a blob URL, as a `<track>`
 * can't send the token itself.
 */
export const useSidecarSubtitles = (fileId: MaybeRefOrGetter<MediaFileId>) => {
  const tracks = shallowRef<SidecarTrack[]>([]);
  let request: AbortController | undefined;

  const release = () => {
    for (const { src } of tracks.value) URL.revokeObjectURL(src);
    tracks.value = [];
  };

  const load = async () => {
    request?.abort();
    const current = new AbortController();
    request = current;
    release();
    try {
      const { sidecars } = await api.subtitles.getFile({
        params: { fileId: toValue(fileId) },
        signal: current.signal,
      });
      const settled = await Promise.all(
        sidecars
          .filter(({ playable }) => playable)
          .map(async ({ fileName, language, hearingImpaired, forced }) => {
            try {
              const { vtt } = await api.subtitles.read({
                params: { fileId: toValue(fileId), fileName },
                signal: current.signal,
              });
              const src = URL.createObjectURL(new Blob([vtt], { type: 'text/vtt' }));
              return {
                fileName,
                label: sidecarLabel(language, hearingImpaired, forced),
                ...(language !== undefined && { language }),
                src,
              };
            } catch {
              // One that doesn't load leaves the others.
              return undefined;
            }
          }),
      );
      const loaded = settled.filter((track) => track !== undefined);
      if (request !== current) {
        for (const { src } of loaded) URL.revokeObjectURL(src);
        return;
      }
      tracks.value = loaded;
    } catch {
      // Subtitle files are extra: the video plays without them.
    }
  };

  watch(() => toValue(fileId), load, { immediate: true });
  onScopeDispose(() => {
    request?.abort();
    release();
  });

  return { tracks };
};
