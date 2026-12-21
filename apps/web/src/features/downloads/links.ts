import type { FileLinks } from '@arrhub/contracts';

/** Links are asked for again this long before they run out, so a slow tap still works. */
const margin = 60_000;

/** Whether signed links have run out, or are about to. The server gives them 6 hours. */
export const isExpired = (links: Pick<FileLinks, 'expiresAt'>, now = Date.now()): boolean =>
  Date.parse(links.expiresAt) - margin <= now;

/**
 * Hands a file to the browser's own download manager, as a tap on `<a download>` would. The
 * server names the file with Content-Disposition, which iPhone Safari needs to save to Files.
 * The download manager shows progress and, where the browser can, resumes a dropped download.
 */
export const saveFile = (links: Pick<FileLinks, 'downloadUrl' | 'fileName'>): void => {
  const anchor = document.createElement('a');
  anchor.href = links.downloadUrl;
  anchor.download = links.fileName;
  anchor.rel = 'noopener';
  anchor.style.display = 'none';
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
};

/** The home upload speed the estimate assumes, in bits a second. A common cable or fibre plan. */
export const assumedUploadBitsPerSecond = 20_000_000;

/** How long a file takes at the assumed upload speed, such as "about 25 minutes". */
export const formatTransferTime = (
  sizeBytes: number,
  bitsPerSecond = assumedUploadBitsPerSecond,
): string => {
  const minutes = Math.round((sizeBytes * 8) / bitsPerSecond / 60);
  if (minutes < 1) return 'under a minute';
  if (minutes < 60) return `about ${String(minutes)} ${minutes === 1 ? 'minute' : 'minutes'}`;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  const hourText = `${String(hours)} ${hours === 1 ? 'hour' : 'hours'}`;
  return rest === 0 ? `about ${hourText}` : `about ${hourText} ${String(rest)} min`;
};
