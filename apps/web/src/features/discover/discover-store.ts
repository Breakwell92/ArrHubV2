import {
  type DiscoverSection,
  type DiscoverUnavailable,
  type LibraryTitleDetail,
  type MetadataResult,
  problemTypes,
} from '@arrhub/contracts';
import { ApiError } from '@arrhub/contracts/client';
import { defineStore } from 'pinia';
import { shallowRef } from 'vue';
import { api } from '@/api';
import { useLibraryOptionsStore } from '@/features/library/options-store';
import { useResource } from '@/stores/_base/resource';

/** One title the same way wherever it shows up, as the same title can be in several rows. */
export const keyOf = ({
  mediaType,
  externalIds,
}: Pick<MetadataResult, 'mediaType' | 'externalIds'>) =>
  `${mediaType}:${Object.entries(externalIds)
    .map(([source, value]) => `${source}=${value}`)
    .sort()
    .join(',')}`;

/** What happened to a title added from this screen. */
export type AddOutcome =
  | { state: 'adding' }
  | { state: 'added'; library: NonNullable<MetadataResult['library']> }
  | { state: 'failed'; reason: string };

const reasonOf = (error: unknown) => {
  if (error instanceof ApiError) return error.message;
  if (error instanceof TypeError) return "The server can't be reached";
  return 'It could not be added';
};

/** The rows to browse, and titles added from them with the default settings. */
export const useDiscoverStore = defineStore('discover', () => {
  /** Media types with nothing to suggest because a provider isn't set up, as last loaded. */
  const unavailable = shallowRef<DiscoverUnavailable[]>([]);
  const resource = useResource(
    async (signal) => {
      const answer = await api.metadata.discover({ signal });
      unavailable.value = answer.unavailable ?? [];
      return answer.rows satisfies DiscoverSection[];
    },
    {
      // Adding or importing elsewhere changes what is owned.
      refetchOn: ['import_done'],
      isEmpty: (rows) => rows.every((row) => row.items.length === 0),
    },
  );
  const options = useLibraryOptionsStore();

  const outcomes = shallowRef<Record<string, AddOutcome>>({});
  const settle = (key: string, outcome: AddOutcome) => {
    outcomes.value = { ...outcomes.value, [key]: outcome };
  };

  /** Where a title stands now: added here, or as the server last said. */
  const libraryOf = (result: MetadataResult) => {
    const outcome = outcomes.value[keyOf(result)];
    return outcome?.state === 'added' ? outcome.library : result.library;
  };

  /** Records a title added in the add-title sheet, so its card changes too. */
  const markAdded = (result: MetadataResult, title: LibraryTitleDetail) => {
    settle(keyOf(result), { state: 'added', library: { titleId: title.id, status: title.status } });
  };

  /**
   * Adds a title as the add-title sheet would without changes: the media type's default quality
   * profile and its first media folder, monitored, searching now.
   */
  const quickAdd = async (result: MetadataResult) => {
    const key = keyOf(result);
    if (outcomes.value[key]?.state === 'adding') return;
    settle(key, { state: 'adding' });
    try {
      if (options.data === undefined) await options.refresh();
      const settings = options.data;
      if (settings === undefined) throw new Error("The library's settings didn't load");
      const { mediaType, externalIds } = result;
      const defaults = settings.defaultQualityProfiles;
      const qualityProfileId = defaults && (defaults[mediaType] ?? settings.profiles[0]?.id);
      const rootFolder = options.foldersFor(mediaType)[0];
      const title = await api.library.add({
        body: {
          mediaType,
          externalIds,
          monitored: true,
          searchNow: true,
          ...(qualityProfileId && { qualityProfileId }),
          ...(rootFolder && { rootFolder }),
        },
      });
      markAdded(result, title);
    } catch (error) {
      settle(key, { state: 'failed', reason: reasonOf(error) });
      // It was added somewhere else meanwhile, so the rows are out of date.
      if (error instanceof ApiError && error.type === problemTypes.alreadyInLibrary) {
        void resource.refresh();
      }
    }
  };

  return { ...resource, unavailable, outcomes, libraryOf, markAdded, quickAdd };
});
