import type {
  Episode,
  EpisodeId,
  ExternalIds,
  Indexer,
  IndexerId,
  LanguagePreference,
  MediaType,
  QualityProfile,
  QualityProfileId,
  Season,
  SeasonId,
  Title,
  TitleId,
} from '@arrhub/contracts';
import type { NewQualityProfile } from './quality.js';

/** What the import needs to know about V2 before it plans. */
export interface TargetState {
  titles: readonly Title[];
  qualityProfiles: readonly QualityProfile[];
  indexers: readonly Indexer[];
  mediaFolders: readonly { mediaType: MediaType; path: string }[];
  /** The media roots from the config. When there are none, the media folders are the roots. */
  configuredRoots: readonly string[];
  /** The bundled indexer definitions. */
  definitions: readonly { id: string; name: string; links: readonly string[] }[];
  /** Whether titles of this type can be looked up, so added. */
  canLookUp: Partial<Record<MediaType, boolean>>;
}

export interface NewIndexer {
  name: string;
  kind: 'definition';
  definitionId: string;
  baseUrl: string;
  enabled: boolean;
  priority: number;
  minSeeders: number;
  useFlareSolverr: boolean;
}

export interface NewTitle {
  mediaType: MediaType;
  externalIds: ExternalIds;
  monitored: boolean;
  qualityProfileId?: QualityProfileId;
  rootFolder?: string;
  /** The title's own folder, which new downloads go in. */
  folder?: string;
  languagePreference?: LanguagePreference;
}

export interface TitleChildren {
  seasons: readonly Season[];
  episodes: readonly Episode[];
}

/**
 * V2, as the import reads and changes it. The server makes the changes through its own add flows,
 * so imported things are what the app would make itself. Each change throws with a message the
 * user can read when it fails.
 */
export interface ImportTarget {
  state(): Promise<TargetState>;
  children(titleId: TitleId): TitleChildren;
  /** Whether a file at this path is in the library already. */
  hasFile(path: string): boolean;
  /** Whether there is a file at this path. Only looks. */
  fileExists(path: string): Promise<boolean>;

  addMediaFolder(folder: { mediaType: MediaType; path: string }): Promise<void>;
  createProfile(profile: NewQualityProfile): Promise<QualityProfileId>;
  updateProfile(id: QualityProfileId, profile: NewQualityProfile): Promise<void>;
  createIndexer(indexer: NewIndexer): Promise<void>;
  updateIndexer(id: IndexerId, changes: { enabled: boolean; priority: number }): Promise<void>;
  addTitle(title: NewTitle): Promise<{ id: TitleId } & TitleChildren>;
  updateTitle(
    id: TitleId,
    changes: { monitored: boolean; qualityProfileId?: QualityProfileId; folder?: string },
  ): Promise<void>;
  setSeasonMonitored(titleId: TitleId, seasonId: SeasonId, monitored: boolean): Promise<void>;
  setLanguagePreference(titleId: TitleId, preference: LanguagePreference): Promise<void>;
  recordFile(file: {
    titleId: TitleId;
    episodeIds: EpisodeId[];
    path: string;
    sizeBytes: number;
    quality?: string;
    releaseGroup?: string;
  }): Promise<void>;
}
