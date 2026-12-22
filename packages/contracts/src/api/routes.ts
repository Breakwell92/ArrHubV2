import { aiRoutes } from './ai.js';
import { attentionRoutes } from './attention.js';
import { backupRoutes } from './backup.js';
import { discoveryRoutes } from './discovery.js';
import { chatRoutes } from './chat.js';
import { eventRoutes } from './events.js';
import { healthRoutes } from './health.js';
import { copyRoutes, fileRoutes } from './files.js';
import { gameRoutes } from './games.js';
import { indexerRoutes } from './indexers.js';
import { languageRoutes } from './language.js';
import { calendarRoutes, libraryRoutes } from './library.js';
import { libraryImportRoutes } from './library-import.js';
import { metadataRoutes } from './metadata.js';
import { migrateRoutes } from './migrate.js';
import { feedbackRoutes } from './feedback.js';
import { musicRoutes } from './music.js';
import { plexRoutes } from './plex.js';
import { deviceRoutes, memberRoutes, sessionRoutes } from './members.js';
import { pushRoutes } from './push.js';
import { qualityRoutes } from './quality.js';
import { blocklistRoutes, historyRoutes, queueRoutes } from './queue.js';
import { titleRequestRoutes } from './requests.js';
import { searchRoutes } from './search.js';
import { subtitleRoutes } from './subtitles.js';
import { downloadClientRoutes, settingsRoutes, systemRoutes } from './settings.js';

/** Every route of the API, by feature. */
export const routes = {
  session: sessionRoutes,
  members: memberRoutes,
  devices: deviceRoutes,
  library: libraryRoutes,
  games: gameRoutes,
  calendar: calendarRoutes,
  metadata: metadataRoutes,
  requests: titleRequestRoutes,
  discovery: discoveryRoutes,
  search: searchRoutes,
  queue: queueRoutes,
  history: historyRoutes,
  blocklist: blocklistRoutes,
  attention: attentionRoutes,
  indexers: indexerRoutes,
  downloadClient: downloadClientRoutes,
  quality: qualityRoutes,
  language: languageRoutes,
  ai: aiRoutes,
  chat: chatRoutes,
  files: fileRoutes,
  copies: copyRoutes,
  subtitles: subtitleRoutes,
  settings: settingsRoutes,
  system: systemRoutes,
  health: healthRoutes,
  events: eventRoutes,
  migrate: migrateRoutes,
  libraryImport: libraryImportRoutes,
  backup: backupRoutes,
  plex: plexRoutes,
  feedback: feedbackRoutes,
  push: pushRoutes,
  music: musicRoutes,
};
export type Routes = typeof routes;
