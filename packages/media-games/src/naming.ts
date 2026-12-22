import type { GamePlatform, NamingRequest } from '@arrhub/contracts';
import { platformInfo } from './platforms.js';

// Characters Windows refuses in a name, and control characters.
const UNSAFE = /[<>:"/\\|?*\p{Cc}]/gu;

/** A folder or file name that works on Windows and Linux. */
export function safeName(name: string): string {
  const cleaned = name
    .replace(/:\s*/g, ' - ')
    .replace(UNSAFE, '')
    .replace(/\s+/g, ' ')
    .trim()
    // Windows drops dots and spaces at the end.
    .replace(/[. ]+$/, '');
  return cleaned === '' || cleaned === '..' ? '_' : cleaned;
}

/** "Starfall Odyssey (2019)", the game's own folder. */
export const gameFolder = (title: string, year?: number) =>
  safeName(year === undefined ? title : `${title} (${String(year)})`);

/**
 * The platform's folder, the game's folder, then the file's path in the release as it was released,
 * so archives, their parts and ROMs keep their names and folders:
 * `Nintendo Switch/Starfall Odyssey (2019)/Starfall.Odyssey.NSW-GRP/grp-starfall.nsp`. The game's
 * folder is `folder` when it has one already, from its files, and otherwise its name and year.
 */
export function buildGamePath(
  request: NamingRequest,
  platform: GamePlatform,
  folder?: string,
): string {
  const { item, file } = request;
  const inRelease = file.path.split('/').filter(Boolean).map(safeName);
  const { title, year } = item.title;
  const own = folder === undefined ? gameFolder(title, year) : safeName(folder);
  return [platformInfo(platform).folder, own, ...inRelease].join('/');
}
