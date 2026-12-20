import type { TorrentStatus } from '@arrhub/contracts';
import { z } from 'zod';

/** The fields we use from an entry in `torrents/info`. */
export const TorrentSchema = z.object({
  hash: z.string().regex(/^[0-9a-f]{40}$/),
  // Empty when the torrent doesn't have that kind of hash.
  infohash_v1: z.string(),
  infohash_v2: z.string(),
  name: z.string(),
  state: z.string(),
  category: z.string(),
  tags: z.string(),
  size: z.number(),
  completed: z.number(),
  progress: z.number(),
  dlspeed: z.number(),
  eta: z.number(),
  num_complete: z.number(),
  num_incomplete: z.number(),
  save_path: z.string(),
  content_path: z.string(),
  inactive_seeding_time_limit: z.number(),
  // Since 5.2 and 5.3.
  share_limit_action: z.string().optional(),
  share_limits_mode: z.string().optional(),
});
export type Torrent = z.infer<typeof TorrentSchema>;

/** What qBittorrent sends when it has no ETA: 100 days. */
const NO_ETA = 8_640_000;

// `paused` became `stopped` in 5.0.
const STATUSES: Partial<Record<string, TorrentStatus['status']>> = {
  error: 'error',
  missingFiles: 'error',
  metaDL: 'downloading',
  forcedMetaDL: 'downloading',
  downloading: 'downloading',
  forcedDL: 'downloading',
  // It starts by itself when its turn comes.
  queuedDL: 'downloading',
  stalledDL: 'stalled',
  pausedDL: 'paused',
  stoppedDL: 'paused',
  uploading: 'seeding',
  forcedUP: 'seeding',
  stalledUP: 'seeding',
  queuedUP: 'seeding',
  pausedUP: 'complete',
  stoppedUP: 'complete',
  checkingDL: 'checking',
  checkingUP: 'checking',
  checkingResumeData: 'checking',
  // A finished torrent can still be moving to its save path, so its files aren't ready.
  moving: 'checking',
};

export function toStatus(torrent: Torrent): TorrentStatus {
  const status = STATUSES[torrent.state] ?? 'checking';
  const sizeBytes = Math.max(0, torrent.size);
  // Once it has finished, the ETA is for reaching the seeding limits.
  const hasEta =
    (status === 'downloading' || status === 'stalled') && torrent.eta >= 0 && torrent.eta < NO_ETA;
  return {
    infoHash: torrent.hash,
    torrentName: torrent.name || torrent.hash,
    status,
    sizeBytes,
    downloadedBytes: clamp(torrent.completed, sizeBytes),
    progress: clamp(torrent.progress, 1),
    downloadBytesPerSecond: Math.max(0, torrent.dlspeed),
    tags: torrent.tags.split(',').flatMap((tag) => tag.trim() || []),
    savePath: torrent.save_path,
    ...(torrent.category && { category: torrent.category }),
    ...(torrent.content_path && { contentPath: torrent.content_path }),
    ...(torrent.num_complete >= 0 && { seeders: torrent.num_complete }),
    ...(torrent.num_incomplete >= 0 && { leechers: torrent.num_incomplete }),
    ...(hasEta && { etaSeconds: torrent.eta }),
    ...(status === 'error' && {
      error:
        torrent.state === 'missingFiles'
          ? "the torrent's files are missing"
          : 'qBittorrent stopped the torrent because of an error',
    }),
  };
}

function clamp(value: number, max: number): number {
  return Math.min(Math.max(0, value), max);
}
