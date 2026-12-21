import { afterEach, expect, it, vi } from 'vitest';
import {
  absoluteUrl,
  androidVlcUrl,
  copyText,
  detectPlatform,
  iosVlcUrl,
  m3uPlaylist,
  playlistName,
  saveTextFile,
} from './vlc';

const agents = {
  iphone:
    'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1',
  ipad: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15',
  android:
    'Mozilla/5.0 (Linux; Android 15; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36',
  windows:
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36 Edg/131.0',
};

afterEach(() => {
  vi.unstubAllGlobals();
  document.body.innerHTML = '';
});

it('tells phones from computers, including an iPad that says it is a Mac', () => {
  expect(detectPlatform({ userAgent: agents.iphone, maxTouchPoints: 5 })).toBe('ios');
  expect(detectPlatform({ userAgent: agents.ipad, maxTouchPoints: 5 })).toBe('ios');
  expect(detectPlatform({ userAgent: agents.ipad, maxTouchPoints: 0 })).toBe('desktop');
  expect(detectPlatform({ userAgent: agents.android, maxTouchPoints: 5 })).toBe('android');
  expect(detectPlatform({ userAgent: agents.windows, maxTouchPoints: 0 })).toBe('desktop');
  // Client hints win when the browser sends them, as Chrome with a reduced user agent does.
  expect(
    detectPlatform({
      userAgent: 'Mozilla/5.0 (Linux; Android 10; K) Chrome/131.0 Mobile',
      userAgentData: { platform: 'Android', mobile: true },
    }),
  ).toBe('android');
  expect(
    detectPlatform({ userAgent: agents.windows, userAgentData: { platform: 'Windows' } }),
  ).toBe('desktop');
});

it('makes a server path whole against the page', () => {
  expect(absoluteUrl('/api/files/1/stream?signature=a%2Bb', 'https://arrhub.tail1234.ts.net')).toBe(
    'https://arrhub.tail1234.ts.net/api/files/1/stream?signature=a%2Bb',
  );
  expect(absoluteUrl('/api/files/1/stream?signature=x', 'http://192.168.1.10:4848')).toBe(
    'http://192.168.1.10:4848/api/files/1/stream?signature=x',
  );
});

it('opens VLC for iOS with the whole address encoded', () => {
  expect(iosVlcUrl('https://home.example/api/files/1/stream?signature=a%2Bb&x=1')).toBe(
    'vlc-x-callback://x-callback-url/stream?url=https%3A%2F%2Fhome.example%2Fapi%2Ffiles%2F1%2Fstream%3Fsignature%3Da%252Bb%26x%3D1',
  );
});

it('opens VLC for Android with an intent, keeping http or https', () => {
  expect(
    androidVlcUrl(
      'https://home.example/api/files/1/stream?signature=s',
      'Dune: Part Two (2024).mkv',
    ),
  ).toBe(
    'intent://home.example/api/files/1/stream?signature=s#Intent;scheme=https;package=org.videolan.vlc;type=video/*;S.title=Dune%3A%20Part%20Two%20(2024).mkv;end',
  );
  expect(androidVlcUrl('http://192.168.1.10:4848/api/files/1/stream?signature=s', 'E1')).toBe(
    'intent://192.168.1.10:4848/api/files/1/stream?signature=s#Intent;scheme=http;package=org.videolan.vlc;type=video/*;S.title=E1;end',
  );
});

it('writes an M3U playlist in order, one name and address each', () => {
  expect(
    m3uPlaylist([
      { name: 'Show S01E01.mkv', url: 'https://home.example/api/files/1/stream?signature=a' },
      { name: 'Show\nS01E02.mkv', url: 'https://home.example/api/files/2/stream?signature=b' },
    ]),
  ).toBe(
    [
      '#EXTM3U',
      '#EXTINF:-1,Show S01E01.mkv',
      'https://home.example/api/files/1/stream?signature=a',
      '#EXTINF:-1,Show S01E02.mkv',
      'https://home.example/api/files/2/stream?signature=b',
      '',
    ].join('\n'),
  );
  expect(playlistName('Dune: Part Two (2024).mkv')).toBe('Dune: Part Two (2024).m3u');
  expect(playlistName('no-extension')).toBe('no-extension.m3u');
});

it('saves the playlist as a file', async () => {
  vi.stubGlobal(
    'URL',
    class extends URL {
      static override createObjectURL = () => 'blob:x';
      static override revokeObjectURL = () => undefined;
    },
  );
  const saved: { name: string; href: string }[] = [];
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
    this: HTMLAnchorElement,
  ) {
    saved.push({ name: this.download, href: this.getAttribute('href') ?? '' });
  });
  saveTextFile('Film.m3u', '#EXTM3U\n');
  expect(saved).toEqual([{ name: 'Film.m3u', href: 'blob:x' }]);
  expect(document.querySelector('a')).toBeNull();
  await Promise.resolve();
});

it('copies with the clipboard, and says when it cannot', async () => {
  const writeText = vi.fn().mockResolvedValue(undefined);
  vi.stubGlobal('navigator', { userAgent: navigator.userAgent, clipboard: { writeText } });
  expect(await copyText('https://x')).toBe(true);
  expect(writeText).toHaveBeenCalledWith('https://x');
  vi.stubGlobal('navigator', { userAgent: navigator.userAgent });
  expect(await copyText('https://x')).toBe(false);
});
