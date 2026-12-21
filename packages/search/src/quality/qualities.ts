// The order is ported from the weights of DefaultQualityDefinitions in Radarr's
// src/NzbDrone.Core/Qualities/Quality.cs. Copyright the Radarr contributors, GPL-3.0.
import type { Quality } from '@arrhub/contracts';
import { musicQualities } from '@arrhub/parser';

// Name, resolution and source, worst to best. Names and sources are the parser's. Qualities in the
// same group, such as WEBDL-1080p and WEBRip-1080p, share an order, as in Radarr.
const groups: (readonly [name: string, resolution: number | undefined, source: string])[][] = [
  [['WORKPRINT', undefined, 'WORKPRINT']],
  [['CAM', undefined, 'CAM']],
  [['TELESYNC', undefined, 'TELESYNC']],
  [['TELECINE', undefined, 'TELECINE']],
  [['REGIONAL', 480, 'DVD']],
  [['DVDSCR', 480, 'DVD']],
  [['SDTV', 480, 'TV']],
  [['DVD', undefined, 'DVD']],
  [['DVD-R', 480, 'DVD']],
  [
    ['WEBDL-480p', 480, 'WEB-DL'],
    ['WEBRip-480p', 480, 'WEBRip'],
  ],
  [['Bluray-480p', 480, 'BluRay']],
  [['Bluray-576p', 576, 'BluRay']],
  [['HDTV-720p', 720, 'TV']],
  [
    ['WEBDL-720p', 720, 'WEB-DL'],
    ['WEBRip-720p', 720, 'WEBRip'],
  ],
  [['Bluray-720p', 720, 'BluRay']],
  [['HDTV-1080p', 1080, 'TV']],
  [
    ['WEBDL-1080p', 1080, 'WEB-DL'],
    ['WEBRip-1080p', 1080, 'WEBRip'],
  ],
  [['Bluray-1080p', 1080, 'BluRay']],
  [['Remux-1080p', 1080, 'Remux']],
  [['HDTV-2160p', 2160, 'TV']],
  [
    ['WEBDL-2160p', 2160, 'WEB-DL'],
    ['WEBRip-2160p', 2160, 'WEBRip'],
  ],
  [['Bluray-2160p', 2160, 'BluRay']],
  [['Remux-2160p', 2160, 'Remux']],
  [['BR-DISK', 1080, 'BluRay']],
  [['Raw-HD', 1080, 'TV']],
];

/** The qualities of films, series and anime, worst to best. */
export const videoQualities: readonly Quality[] = groups.flatMap((group, order) =>
  group.map(([name, resolution, source]) => ({
    name,
    ...(resolution !== undefined && { resolution }),
    source,
    order,
  })),
);

/** Music's, by format and bitrate as the music parser names them, after the video ones. */
export const audioQualities: readonly Quality[] = musicQualities.map(({ name, format, order }) => ({
  name,
  source: 'Audio',
  codec: format,
  order: groups.length + order,
  mediaType: 'music',
}));

/** Every quality a profile can allow, worst to best. */
export const qualities: readonly Quality[] = [...videoQualities, ...audioQualities];

const names = new Set(qualities.map(({ name }) => name));

export const isQuality = (name: string): boolean => names.has(name);
