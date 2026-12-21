/**
 * Handing a stream to VLC. Phones have a link VLC answers; desktop browsers have none that works
 * everywhere, so a computer gets a small .m3u playlist, which VLC opens on Windows, macOS and Linux.
 *
 * - iOS and iPadOS: `vlc-x-callback://x-callback-url/stream?url=<encoded url>`, from VideoLAN's
 *   https://wiki.videolan.org/Documentation:IOS (x-callback-url).
 * - Android: an `intent://` URL (https://developer.chrome.com/docs/android/intents) for
 *   ACTION_VIEW with package org.videolan.vlc, a video type and the `title` extra, as
 *   https://wiki.videolan.org/Android_Player_Intents describes.
 */

export type Platform = 'ios' | 'android' | 'desktop';

/** What platform detection reads, so tests can pass their own. */
export interface NavigatorLike {
  userAgent: string;
  maxTouchPoints?: number;
  userAgentData?: { platform?: string; mobile?: boolean } | undefined;
}

/** iPhone, iPad, Android or a computer. iPadOS says it is a Mac, but a Mac has no touch screen. */
export const detectPlatform = (nav: NavigatorLike = navigator): Platform => {
  const hinted = nav.userAgentData?.platform?.toLowerCase();
  if (hinted === 'android') return 'android';
  if (hinted === 'ios') return 'ios';
  const agent = nav.userAgent;
  if (/android/i.test(agent)) return 'android';
  if (/iphone|ipad|ipod/i.test(agent)) return 'ios';
  if (/macintosh/i.test(agent) && (nav.maxTouchPoints ?? 0) > 1) return 'ios';
  return 'desktop';
};

/** A server path such as /api/files/1/stream?signature=…, as a whole address another app can open. */
export const absoluteUrl = (path: string, origin = window.location.origin): string =>
  new URL(path, origin).href;

/** Opens VLC for iOS and plays the stream. */
export const iosVlcUrl = (streamUrl: string): string =>
  `vlc-x-callback://x-callback-url/stream?url=${encodeURIComponent(streamUrl)}`;

/** Opens VLC for Android and plays the stream, named `title`. Without VLC, Chrome offers Play. */
export const androidVlcUrl = (streamUrl: string, title: string): string => {
  const url = new URL(streamUrl);
  const scheme = url.protocol.replace(/:$/, '');
  const target = `${url.host}${url.pathname}${url.search}`;
  return [
    `intent://${target}#Intent`,
    `scheme=${scheme}`,
    'package=org.videolan.vlc',
    'type=video/*',
    `S.title=${encodeURIComponent(title)}`,
    'end',
  ].join(';');
};

export interface PlaylistEntry {
  name: string;
  url: string;
}

/** An extended M3U playlist: one #EXTINF line with the name, then the address, for each file. */
export const m3uPlaylist = (entries: readonly PlaylistEntry[]): string =>
  [
    '#EXTM3U',
    ...entries.flatMap(({ name, url }) => [
      `#EXTINF:-1,${name.replace(/[\r\n]+/g, ' ')}`,
      url.replace(/[\r\n]+/g, ''),
    ]),
    '',
  ].join('\n');

/** Such as "Severance S01E01.m3u" for "Severance S01E01.mkv". */
export const playlistName = (name: string): string =>
  `${name.replace(/\.[^./\\]+$/, '') || 'ArrHub'}.m3u`;

/** Saves text as a file, through the browser's downloads. */
export const saveTextFile = (fileName: string, text: string, type = 'audio/x-mpegurl'): void => {
  const href = URL.createObjectURL(new Blob([text], { type }));
  const anchor = document.createElement('a');
  anchor.href = href;
  anchor.download = fileName;
  anchor.style.display = 'none';
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  // Some browsers read the blob after the click returns.
  setTimeout(() => {
    URL.revokeObjectURL(href);
  }, 10_000);
};

/** Puts text on the clipboard. False when the browser won't, such as over plain http. */
export const copyText = async (text: string): Promise<boolean> => {
  try {
    if (!(navigator as Partial<Navigator>).clipboard) return false;
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
};
