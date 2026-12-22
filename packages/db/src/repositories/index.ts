import type { Context } from '../context.js';
import { DeviceRepository } from './access.js';
import { AttentionRepository } from './attention.js';
import { CacheRepository } from './cache.js';
import { BlocklistRepository, DownloadItemRepository, GrabRepository } from './downloads.js';
import { EpisodeRepository, SeasonRepository } from './episodes.js';
import { GameCategoryPlatformRepository, GamePlatformRepository } from './games.js';
import { ImportRepository } from './imports.js';
import { IndexerRepository } from './indexers.js';
import { HistoryRepository, MediaFileRepository } from './library.js';
import { MemberRepository } from './members.js';
import { MusicAlbumRepository, MusicArtistRepository, MusicTrackRepository } from './music.js';
import { PushSubscriptionRepository } from './push.js';
import { QualityProfileRepository } from './quality.js';
import { ReleaseRepository } from './releases.js';
import { ReputationRepository } from './reputation.js';
import { ReleasePickRepository, ShortlistRepository } from './search.js';
import { AiSettingsRepository, DownloadClientRepository, SettingsRepository } from './settings.js';
import { TitleRequestRepository } from './requests.js';
import { TitleRepository } from './titles.js';

export const createRepositories = (context: Context) => ({
  titles: new TitleRepository(context),
  seasons: new SeasonRepository(context),
  episodes: new EpisodeRepository(context),
  files: new MediaFileRepository(context),
  history: new HistoryRepository(context),
  qualityProfiles: new QualityProfileRepository(context),
  indexers: new IndexerRepository(context),
  downloadClient: new DownloadClientRepository(context),
  ai: new AiSettingsRepository(context),
  settings: new SettingsRepository(context),
  releases: new ReleaseRepository(context),
  shortlists: new ShortlistRepository(context),
  picks: new ReleasePickRepository(context),
  grabs: new GrabRepository(context),
  downloads: new DownloadItemRepository(context),
  blocklist: new BlocklistRepository(context),
  imports: new ImportRepository(context),
  attention: new AttentionRepository(context),
  reputation: new ReputationRepository(context),
  cache: new CacheRepository(context),
  devices: new DeviceRepository(context),
  members: new MemberRepository(context),
  titleRequests: new TitleRequestRepository(context),
  pushSubscriptions: new PushSubscriptionRepository(context),
  gamePlatforms: new GamePlatformRepository(context),
  gameCategories: new GameCategoryPlatformRepository(context),
  musicArtists: new MusicArtistRepository(context),
  musicAlbums: new MusicAlbumRepository(context),
  musicTracks: new MusicTrackRepository(context),
});

export type Repositories = ReturnType<typeof createRepositories>;
