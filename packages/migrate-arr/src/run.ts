import type { ArrImportItem, ArrImportResult, QualityProfileId, TitleId } from '@arrhub/contracts';
import type { Plan, PlannedTitle } from './plan.js';
import { qualityName } from './quality.js';
import type { ImportTarget, TitleChildren } from './target.js';

type Kind = keyof ArrImportResult['added'];

const zero = () => ({ titles: 0, indexers: 0, qualityProfiles: 0, mediaFolders: 0, files: 0 });
const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));
const fileName = (path: string) => path.split(/[\\/]/).pop() ?? path;

/** Sets each season's monitoring as the app had it, where the season numbers match. */
const matchSeasons = async (
  target: ImportTarget,
  titleId: TitleId,
  children: TitleChildren,
  wanted: PlannedTitle['seasons'],
) => {
  for (const { seasonNumber, monitored } of wanted) {
    const season = children.seasons.find((stored) => stored.seasonNumber === seasonNumber);
    if (season && season.monitored !== monitored) {
      await target.setSeasonMonitored(titleId, season.id, monitored);
    }
  }
};

/**
 * Carries out a plan, in an order where each part finds what it needs: folders, profiles,
 * indexers, titles, then files. What fails is listed, and the rest goes on.
 */
export const runPlan = async (plan: Plan, target: ImportTarget): Promise<ArrImportResult> => {
  const result: ArrImportResult = { added: zero(), updated: zero(), failed: [] };
  const attempt = async (kind: Kind, item: ArrImportItem, work: () => Promise<void>) => {
    try {
      await work();
      result[item.action === 'add' ? 'added' : 'updated'][kind] += 1;
      return true;
    } catch (error) {
      result.failed.push({ name: item.name, action: 'skip', reason: messageOf(error) });
      return false;
    }
  };

  for (const folder of plan.mediaFolders) {
    if (folder.action !== 'add') continue;
    await attempt('mediaFolders', folder, () =>
      target.addMediaFolder({ mediaType: folder.mediaType, path: folder.name }),
    );
  }

  const profileIds = new Map<string, QualityProfileId>();
  for (const { item, name, profile, existingId } of plan.qualityProfiles) {
    if (existingId !== undefined) profileIds.set(name.toLowerCase(), existingId);
    if (!profile || item.action === 'skip') continue;
    await attempt('qualityProfiles', item, async () => {
      if (existingId === undefined)
        profileIds.set(name.toLowerCase(), await target.createProfile(profile));
      else await target.updateProfile(existingId, profile);
    });
  }

  for (const { item, create, update } of plan.indexers) {
    if (create) await attempt('indexers', item, () => target.createIndexer(create));
    else if (update) {
      const { id, ...changes } = update;
      await attempt('indexers', item, () => target.updateIndexer(id, changes));
    }
  }

  for (const title of plan.titles) {
    const { item, existing } = title;
    const qualityProfileId =
      title.profileName === undefined ? undefined : profileIds.get(title.profileName.toLowerCase());
    let titleId = existing?.id;
    if (item.action === 'add') {
      await attempt('titles', item, async () => {
        const added = await target.addTitle({
          mediaType: item.mediaType,
          externalIds: title.externalIds,
          monitored: title.monitored,
          ...(qualityProfileId !== undefined && { qualityProfileId }),
          ...(title.rootFolder !== undefined && { rootFolder: title.rootFolder }),
          ...(title.folder !== undefined && { folder: title.folder }),
          ...(title.languagePreference !== undefined && {
            languagePreference: title.languagePreference,
          }),
        });
        titleId = added.id;
        await matchSeasons(target, added.id, added, title.seasons);
      });
    } else if (item.action === 'update' && existing) {
      await attempt('titles', item, async () => {
        await target.updateTitle(existing.id, {
          monitored: title.monitored,
          ...(qualityProfileId !== undefined && { qualityProfileId }),
          ...(title.folder !== undefined &&
            existing.folder === undefined && { folder: title.folder }),
        });
        if (
          title.languagePreference !== undefined &&
          title.languagePreference !== existing.languagePreference
        ) {
          await target.setLanguagePreference(existing.id, title.languagePreference);
        }
        await matchSeasons(target, existing.id, target.children(existing.id), title.seasons);
      });
    }
    if (titleId === undefined || title.files.length === 0) continue;

    const { episodes } = target.children(titleId);
    for (const file of title.files) {
      const name = `${item.name}: ${fileName(file.path)}`;
      await attempt('files', { name, action: 'add' }, async () => {
        const episodeIds = file.episodes.flatMap(({ seasonNumber, episodeNumber }) =>
          episodes
            .filter(
              (episode) =>
                episode.seasonNumber === seasonNumber && episode.episodeNumber === episodeNumber,
            )
            .map(({ id }) => id),
        );
        if (file.episodes.length > 0 && episodeIds.length === 0) {
          throw new Error('ArrHub has none of its episodes');
        }
        await target.recordFile({
          titleId: titleId as TitleId,
          episodeIds,
          path: file.path,
          sizeBytes: file.sizeBytes,
          ...(file.quality !== undefined && { quality: qualityName(file.quality) ?? file.quality }),
          ...(file.releaseGroup !== undefined && { releaseGroup: file.releaseGroup }),
        });
      });
    }
  }
  return result;
};
