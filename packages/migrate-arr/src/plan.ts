import { isAbsolute } from 'node:path';
import type {
  ArrApp,
  ArrImportItem,
  ArrImportPreview,
  ExternalIds,
  IndexerId,
  LanguagePreference,
  MediaType,
  QualityProfileId,
  Title,
} from '@arrhub/contracts';
import type { ArrIndexer, ArrMovie, ArrSeries } from './arr.js';
import { languagePreference, profileLanguage } from './language.js';
import { type FolderMapping, inside, mapPath, strictlyInside } from './paths.js';
import { convertProfile, type NewQualityProfile, sameProfile } from './quality.js';
import { type LibraryApp, movieFile, type SourceFile, type Sources } from './read.js';
import type { ImportTarget, NewIndexer, TargetState } from './target.js';

type Item = ArrImportItem;
type TitleItem = ArrImportPreview['titles'][number];

export interface PlannedProfile {
  item: Item;
  /** Its name in V2. */
  name: string;
  profile?: NewQualityProfile;
  existingId?: QualityProfileId;
}

export interface PlannedIndexer {
  item: Item;
  create?: NewIndexer;
  update?: { id: IndexerId; enabled: boolean; priority: number };
}

export interface PlannedTitle {
  item: TitleItem;
  existing?: Title;
  externalIds: ExternalIds;
  monitored: boolean;
  profileName?: string;
  rootFolder?: string;
  /** The title's own folder in the app, which new downloads keep using. */
  folder?: string;
  languagePreference?: LanguagePreference;
  seasons: { seasonNumber: number; monitored: boolean }[];
  /** Files to record once the title is there. */
  files: SourceFile[];
}

/** Everything an import would do. The preview is made from it, and the import carries it out. */
export interface Plan {
  sources: Sources['statuses'];
  mediaFolders: (Item & { mediaType: MediaType })[];
  qualityProfiles: PlannedProfile[];
  indexers: PlannedIndexer[];
  titles: PlannedTitle[];
  files: Item[];
}

export interface PlanOptions {
  folderMappings?: readonly FolderMapping[];
  recordFiles?: boolean;
}

const labels = { radarr: 'Films', sonarr: 'Series' } as const;
const add = (name: string, reason?: string): Item => ({
  name,
  action: 'add',
  ...(reason !== undefined && { reason }),
});
const update = (name: string, reason?: string): Item => ({
  name,
  action: 'update',
  ...(reason !== undefined && { reason }),
});
const skip = (name: string, reason: string): Item => ({ name, action: 'skip', reason });
const sameName = (left: string, right: string) => left.toLowerCase() === right.toLowerCase();

/** The folder a title's folder is in, when the app doesn't say. */
const parentOf = (path: string) => path.replace(/[\\/]+$/, '').replace(/[\\/][^\\/]*$/, '');

const planFolders = (sources: Sources, state: TargetState, mappings: readonly FolderMapping[]) => {
  const items: Plan['mediaFolders'] = [];
  const known = state.mediaFolders.map(({ mediaType, path }) => `${mediaType}\n${path}`);
  const apps = [
    ['film', sources.radarr],
    ['series', sources.sonarr],
  ] as const;
  for (const [mediaType, app] of apps) {
    for (const folder of app?.rootFolders ?? []) {
      const path = mapPath(folder, mappings);
      const key = `${mediaType}\n${path}`;
      const name = path;
      const from = path === folder ? undefined : `${folder} in the app`;
      if (known.includes(key)) items.push({ ...skip(name, 'Already in ArrHub'), mediaType });
      else if (!isAbsolute(path)) {
        items.push({ ...skip(name, 'Not a whole path on this server'), mediaType });
      } else if (
        state.configuredRoots.length > 0 &&
        !state.configuredRoots.some((root) => inside(root, path))
      ) {
        items.push({ ...skip(name, 'Outside the media roots in the config'), mediaType });
      } else {
        known.push(key);
        items.push({ ...add(path, from), mediaType });
      }
    }
  }
  return items;
};

/** The V2 profile each app profile becomes, and the language of a v1 copy. */
interface ProfileTarget {
  name: string;
  language?: string;
  usable: boolean;
}

const planProfiles = (sources: Sources, state: TargetState) => {
  const planned: PlannedProfile[] = [];
  const targets = new Map<string, ProfileTarget>();
  for (const app of ['radarr', 'sonarr'] as const) {
    const data: LibraryApp | undefined = sources[app];
    if (!data) continue;
    const groups = new Map<string, { base?: (typeof data.profiles)[number]; copies: string[] }>();
    for (const profile of data.profiles) {
      const { baseName, language } = profileLanguage(profile, data.customFormats);
      const name = `${labels[app]} ${baseName}`;
      const group = groups.get(name) ?? { copies: [] };
      groups.set(name, group);
      if (language === undefined) group.base = profile;
      else group.copies.push(profile.name);
      targets.set(`${app}:${String(profile.id)}`, {
        name,
        usable: false,
        ...(language !== undefined && { language }),
      });
    }
    for (const [name, group] of groups) {
      // A v1 copy whose base is gone stands in for it.
      const source =
        group.base ?? data.profiles.find((profile) => profile.name === group.copies[0]);
      if (!source) continue;
      for (const copy of group.copies.filter((copy) => copy !== source.name)) {
        planned.push({
          item: skip(copy, `ArrHub v1's language copy: its titles use ${name} and a language`),
          name,
        });
      }
      const converted = convertProfile(source, name, data.definitions);
      if (typeof converted === 'string') {
        planned.push({ item: skip(source.name, converted), name });
        continue;
      }
      // Radarr's profiles are for films, Sonarr's for series.
      const profile = {
        ...converted,
        mediaType: app === 'radarr' ? ('film' as const) : ('series' as const),
      };
      for (const target of targets.values()) if (target.name === name) target.usable = true;
      const existing = state.qualityProfiles.find((stored) => sameName(stored.name, name));
      const label = source.name === name ? name : `${source.name} → ${name}`;
      if (!existing) planned.push({ item: add(label), name, profile });
      else if (sameProfile(existing, profile)) {
        planned.push({ item: skip(label, 'Already up to date'), name, existingId: existing.id });
      } else {
        planned.push({
          item: update(label, 'Replaces the qualities and sizes of the one in ArrHub'),
          name,
          profile,
          existingId: existing.id,
        });
      }
    }
  }
  return { planned, targets };
};

const fieldValue = (indexer: ArrIndexer, name: string) =>
  indexer.fields.find((field) => field.name === name)?.value;

const planIndexers = (sources: Sources, state: TargetState): PlannedIndexer[] =>
  (sources.prowlarr?.indexers ?? []).map((indexer): PlannedIndexer => {
    const { name } = indexer;
    if (indexer.protocol !== undefined && indexer.protocol !== 'torrent') {
      return { item: skip(name, 'ArrHub only searches torrent indexers') };
    }
    if (indexer.privacy !== 'public') {
      return { item: skip(name, 'Private: add it by hand with your own account') };
    }
    const definitionId = indexer.definitionName?.toLowerCase();
    const definition = state.definitions.find(({ id }) => id === definitionId);
    if (!definition) {
      return {
        item: skip(name, 'ArrHub has no definition for it, and won\u2019t search through Prowlarr'),
      };
    }
    const priority = Math.max(1, indexer.priority ?? 25);
    const existing = state.indexers.find((stored) => stored.definitionId === definition.id);
    if (existing) {
      if (existing.enabled === indexer.enable && existing.priority === priority) {
        return { item: skip(name, 'Already in ArrHub') };
      }
      return {
        item: update(name, 'Takes on whether it is on, and its priority'),
        update: { id: existing.id, enabled: indexer.enable, priority },
      };
    }
    const wantedUrl = fieldValue(indexer, 'baseUrl');
    const baseUrl =
      typeof wantedUrl === 'string' && definition.links.includes(wantedUrl)
        ? wantedUrl
        : definition.links[0];
    if (baseUrl === undefined) return { item: skip(name, 'Its definition has no address') };
    const seeders = fieldValue(indexer, 'torrentBaseSettings.appMinimumSeeders');
    return {
      item: add(name),
      create: {
        name,
        kind: 'definition',
        definitionId: definition.id,
        baseUrl,
        enabled: indexer.enable,
        priority,
        minSeeders: typeof seeders === 'number' && seeders >= 0 ? Math.floor(seeders) : 1,
        useFlareSolverr: false,
      },
    };
  });

/** Ids as strings, without the ones the apps leave at 0 or empty. */
const idsOf = (entry: {
  tmdbId?: number | undefined;
  tvdbId?: number | undefined;
  imdbId?: string | null | undefined;
}) => {
  const ids: ExternalIds = {};
  if (entry.tmdbId) ids.tmdb = String(entry.tmdbId);
  if (entry.tvdbId) ids.tvdb = String(entry.tvdbId);
  if (entry.imdbId) ids.imdb = entry.imdbId;
  return ids;
};

const findTitle = (titles: readonly Title[], mediaType: MediaType, ids: ExternalIds) =>
  titles.find(
    (title) =>
      title.mediaType === mediaType &&
      (['tmdb', 'tvdb', 'imdb'] as const).some(
        (source) => ids[source] !== undefined && title.externalIds[source] === ids[source],
      ),
  );

interface TitleContext {
  state: TargetState;
  target: ImportTarget;
  targets: Map<string, ProfileTarget>;
  roots: readonly string[];
  mappings: readonly FolderMapping[];
  seen: Set<string>;
}

const planTitle = (
  app: 'radarr' | 'sonarr',
  entry: ArrMovie | ArrSeries,
  mediaType: MediaType,
  context: TitleContext,
): PlannedTitle | Item => {
  const { state, targets, roots, mappings } = context;
  const base = {
    app: app as ArrApp,
    name: entry.title,
    mediaType,
    ...(entry.year !== undefined && entry.year > 0 && { year: entry.year }),
  };
  const ids = idsOf(entry);
  const key = `${mediaType}:${ids.tmdb ?? ''}:${ids.tvdb ?? ''}:${ids.imdb ?? ''}`;
  if (Object.keys(ids).length === 0)
    return { ...base, ...skip(entry.title, 'It has no TMDB, TVDB or IMDb id') };
  if (context.seen.has(key)) return { ...base, ...skip(entry.title, 'It is in the app twice') };
  context.seen.add(key);

  const notes: string[] = [];
  const profile = targets.get(`${app}:${String(entry.qualityProfileId)}`);
  const profileName = profile?.usable ? profile.name : undefined;
  if (!profileName) notes.push('uses the default quality profile');
  let preference: LanguagePreference | undefined;
  if (profile?.language !== undefined) {
    preference = languagePreference(profile.language, entry.originalLanguage?.name);
    notes.push(
      preference === undefined
        ? `ArrHub can't ask for ${profile.language} audio, so it keeps the default language`
        : `language: ${preference.replace('_', ' ')}`,
    );
  }
  const folder = entry.rootFolderPath ?? (entry.path && parentOf(entry.path));
  const mapped = folder ? mapPath(folder, mappings) : undefined;
  const rootFolder =
    mapped && isAbsolute(mapped) && roots.some((root) => inside(root, mapped)) ? mapped : undefined;
  if (folder && !rootFolder)
    notes.push(`its folder ${folder} isn't a media folder here, so it goes in the default one`);
  // Its own folder, so new downloads go where its files already are, whatever V2 would name it.
  const ownPath = entry.path && mapPath(entry.path, mappings).replace(/(?<=.)[\\/]+$/, '');
  const ownFolder =
    ownPath && isAbsolute(ownPath) && roots.some((root) => strictlyInside(root, ownPath))
      ? ownPath
      : undefined;

  const seasons = 'seasons' in entry ? (entry as ArrSeries).seasons : [];
  const existing = findTitle(state.titles, mediaType, ids);
  const planned = {
    externalIds: ids,
    monitored: entry.monitored,
    ...(profileName !== undefined && { profileName }),
    ...(rootFolder !== undefined && { rootFolder }),
    ...(ownFolder !== undefined && { folder: ownFolder }),
    ...(preference !== undefined && { languagePreference: preference }),
    seasons: seasons.map(({ seasonNumber, monitored }) => ({ seasonNumber, monitored })),
    files: [],
  };
  const reason = notes.length > 0 ? notes.join('; ') : undefined;
  const shown = { ...base, ...(preference !== undefined && { languagePreference: preference }) };
  const capitalised = reason && reason.charAt(0).toUpperCase() + reason.slice(1);
  if (!existing) {
    if (state.canLookUp[mediaType] !== true) {
      return { ...base, ...skip(entry.title, 'ArrHub needs a TMDB key to add it') };
    }
    return { ...planned, item: { ...shown, ...add(entry.title, capitalised) } };
  }

  const currentProfile = state.qualityProfiles.find(({ id }) => id === existing.qualityProfileId);
  const changes: string[] = [];
  if (existing.monitored !== entry.monitored) changes.push('monitoring');
  if (
    profileName !== undefined &&
    (currentProfile === undefined || !sameName(currentProfile.name, profileName))
  ) {
    changes.push('quality profile');
  }
  if (preference !== undefined && existing.languagePreference !== preference)
    changes.push('language');
  // A folder of its own is only filled in, never changed: one set in V2 stays.
  if (ownFolder !== undefined && existing.folder === undefined) changes.push('folder');
  const stored = context.target.children(existing.id).seasons;
  if (
    planned.seasons.some(({ seasonNumber, monitored }) =>
      stored.some(
        (season) => season.seasonNumber === seasonNumber && season.monitored !== monitored,
      ),
    )
  ) {
    changes.push('season monitoring');
  }
  const item =
    changes.length > 0
      ? update(entry.title, `Already in the library: updates its ${changes.join(', ')}`)
      : skip(entry.title, 'Already in the library and up to date');
  return { ...planned, existing, item: { ...shown, ...item } };
};

const planFiles = async (
  title: PlannedTitle,
  files: readonly SourceFile[],
  context: TitleContext,
): Promise<Item | undefined> => {
  if (files.length === 0) return undefined;
  const skipped = new Map<string, number>();
  const note = (why: string) => skipped.set(why, (skipped.get(why) ?? 0) + 1);
  for (const file of files) {
    const path = mapPath(file.path, context.mappings);
    if (!isAbsolute(path) || !context.roots.some((root) => inside(root, path))) {
      note('outside the media folders');
    } else if (context.target.hasFile(path)) note('already in the library');
    else if (!(await context.target.fileExists(path))) note('not found on this server');
    else title.files.push({ ...file, path });
  }
  const count = (n: number) => `${String(n)} ${n === 1 ? 'file' : 'files'}`;
  const why = [...skipped].map(([reason, n]) => `${count(n)} ${reason}`).join(', ');
  const name = title.item.name;
  if (title.files.length === 0) return skip(name, why.charAt(0).toUpperCase() + why.slice(1));
  return add(name, `${count(title.files.length)} as already downloaded${why ? `; ${why}` : ''}`);
};

/** Works out what an import would do. Reads V2 and the files, and changes nothing. */
export const planImport = async (
  sources: Sources,
  target: ImportTarget,
  { folderMappings = [], recordFiles = false }: PlanOptions = {},
): Promise<Plan> => {
  const state = await target.state();
  const mediaFolders = planFolders(sources, state, folderMappings);
  // The folders the import adds count as media roots, as saved folders do.
  const roots =
    state.configuredRoots.length > 0
      ? state.configuredRoots
      : [
          ...state.mediaFolders.map(({ path }) => path),
          ...mediaFolders.filter(({ action }) => action === 'add').map(({ name }) => name),
        ];
  const { planned: qualityProfiles, targets } = planProfiles(sources, state);
  const context: TitleContext = {
    state,
    target,
    targets,
    roots,
    mappings: folderMappings,
    seen: new Set(),
  };

  const titles: PlannedTitle[] = [];
  const skippedTitles: TitleItem[] = [];
  const files: Item[] = [];
  const entries = [
    ...(sources.radarr?.movies ?? []).map((movie) => ({
      app: 'radarr' as const,
      entry: movie,
      mediaType: 'film' as const,
      files: [movieFile(movie)].flatMap((file) => file ?? []),
    })),
    ...(sources.sonarr?.series ?? []).map((series) => ({
      app: 'sonarr' as const,
      entry: series,
      mediaType: 'series' as const,
      files: sources.sonarr?.files.get(series.id) ?? [],
    })),
  ];
  for (const { app, entry, mediaType, files: found } of entries) {
    if ('seriesType' in entry && entry.seriesType === 'anime') {
      skippedTitles.push({
        app,
        mediaType: 'anime',
        ...(entry.year !== undefined && entry.year > 0 && { year: entry.year }),
        ...skip(entry.title, 'Anime comes from AniList in ArrHub: add it there'),
      });
      continue;
    }
    const planned = planTitle(app, entry, mediaType, context);
    if (!('item' in planned)) {
      skippedTitles.push(planned as TitleItem);
      continue;
    }
    titles.push(planned);
    if (recordFiles) {
      const item = await planFiles(planned, found, context);
      if (item) files.push(item);
    }
  }
  return {
    sources: sources.statuses,
    mediaFolders,
    qualityProfiles,
    indexers: planIndexers(sources, state),
    titles: [
      ...titles,
      ...skippedTitles.map((item) => ({
        item,
        externalIds: {},
        monitored: false,
        seasons: [],
        files: [],
      })),
    ],
    files,
  };
};

/** What the user sees of a plan. */
export const previewOf = (plan: Plan): ArrImportPreview => ({
  sources: plan.sources,
  titles: plan.titles.map(({ item }) => item),
  indexers: plan.indexers.map(({ item }) => item),
  qualityProfiles: plan.qualityProfiles.map(({ item }) => item),
  mediaFolders: plan.mediaFolders,
  files: plan.files,
});
