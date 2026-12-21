import { afterEach, expect, it, vi } from 'vitest';
import { formatTransferTime, isExpired, saveFile } from './links';

afterEach(() => {
  document.body.innerHTML = '';
});

it('counts links as run out a minute early', () => {
  const now = Date.parse('2026-12-20T12:00:00Z');
  expect(isExpired({ expiresAt: '2026-12-20T18:00:00Z' }, now)).toBe(false);
  expect(isExpired({ expiresAt: '2026-12-20T12:00:30Z' }, now)).toBe(true);
  expect(isExpired({ expiresAt: '2026-12-20T11:00:00Z' }, now)).toBe(true);
});

it('estimates the time at a home upload speed', () => {
  expect(formatTransferTime(1_000_000)).toBe('under a minute');
  expect(formatTransferTime(150_000_000)).toBe('about 1 minute');
  expect(formatTransferTime(1_400_000_000)).toBe('about 9 minutes');
  expect(formatTransferTime(9_000_000_000)).toBe('about 1 hour');
  expect(formatTransferTime(61_000_000_000)).toBe('about 6 hours 47 min');
});

it('hands a file to the browser with a download link, and tidies up', () => {
  const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
    this: HTMLAnchorElement,
  ) {
    expect(this.getAttribute('href')).toBe('/api/files/1/download?signature=s');
    expect(this.download).toBe('Film (2024).mkv');
  });
  saveFile({ downloadUrl: '/api/files/1/download?signature=s', fileName: 'Film (2024).mkv' });
  expect(click).toHaveBeenCalledOnce();
  expect(document.querySelector('a')).toBeNull();
});
