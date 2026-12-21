import type { FileLinks, MediaFileId } from '@arrhub/contracts';
import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, expect, it, vi } from 'vitest';
import OpenInVlc from './OpenInVlc.vue';
import type { Platform } from './vlc';

const links = (signature: string, expiresAt = new Date(Date.now() + 3_600_000)): FileLinks => ({
  id: 'file-1' as MediaFileId,
  episodeIds: [],
  sizeBytes: 10,
  fileName: 'Film (2024).mkv',
  streamUrl: `/api/files/file-1/stream?signature=${signature}`,
  downloadUrl: `/api/files/file-1/download?signature=${signature}`,
  expiresAt: expiresAt.toISOString(),
});
const stream = (signature: string) =>
  `${window.location.origin}/api/files/file-1/stream?signature=${signature}`;

const mountFor = (platform: Platform, current = links('a'), renew = vi.fn()) =>
  mount(OpenInVlc, { props: { links: current, renew, platform }, attachTo: document.body });

afterEach(() => {
  vi.unstubAllGlobals();
  document.body.innerHTML = '';
});

it('links straight to VLC on an iPhone or iPad', () => {
  const wrapper = mountFor('ios');
  const link = wrapper.get('a');
  expect(link.text()).toBe('Open in VLC');
  expect(link.attributes('href')).toBe(
    `vlc-x-callback://x-callback-url/stream?url=${encodeURIComponent(stream('a'))}`,
  );
  expect(wrapper.text()).toContain('Open Network Stream');
  expect(wrapper.text()).toContain('over Tailscale');
});

it('links to VLC with an intent on Android', () => {
  const wrapper = mountFor('android');
  const href = wrapper.get('a').attributes('href') ?? '';
  expect(href).toMatch(/^intent:\/\/.+\/api\/files\/file-1\/stream\?signature=a#Intent;/);
  expect(href).toContain(';package=org.videolan.vlc;');
  expect(href).toContain(';S.title=Film%20(2024).mkv;end');
});

it('saves a playlist on a computer, which has no link to VLC', async () => {
  const texts: string[] = [];
  vi.stubGlobal(
    'URL',
    class extends URL {
      static override createObjectURL = (blob: Blob) => {
        void blob.text().then((text) => texts.push(text));
        return 'blob:playlist';
      };
      static override revokeObjectURL = () => undefined;
    },
  );
  const names: string[] = [];
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
    this: HTMLAnchorElement,
  ) {
    names.push(this.download);
  });
  const wrapper = mountFor('desktop');
  expect(wrapper.find('a').exists()).toBe(false);
  expect(wrapper.text()).toContain('saves a small playlist');
  const open = wrapper.findAll('button').find((button) => button.text() === 'Open in VLC');
  await open?.trigger('click');
  await flushPromises();
  expect(names).toEqual(['Film (2024).m3u']);
  expect(texts).toEqual([`#EXTM3U\n#EXTINF:-1,Film (2024).mkv\n${stream('a')}\n`]);
});

it('asks for new links before handing over ones that have run out', async () => {
  const renew = vi.fn().mockResolvedValue(links('new'));
  const writeText = vi.fn().mockResolvedValue(undefined);
  vi.stubGlobal('navigator', { userAgent: navigator.userAgent, clipboard: { writeText } });
  const wrapper = mountFor('desktop', links('old', new Date(Date.now() - 1000)), renew);
  const copy = wrapper.findAll('button').find((button) => button.text() === 'Copy stream link');
  await copy?.trigger('click');
  await flushPromises();
  expect(renew).toHaveBeenCalledOnce();
  expect(writeText).toHaveBeenCalledWith(stream('new'));
  expect(wrapper.text()).toContain('Copied');
});

it('shows the link to copy by hand when there is no clipboard', async () => {
  vi.stubGlobal('navigator', { userAgent: navigator.userAgent });
  const wrapper = mountFor('ios');
  const copy = wrapper.findAll('button').find((button) => button.text() === 'Copy stream link');
  await copy?.trigger('click');
  await flushPromises();
  const field = wrapper.get<HTMLInputElement>('input[aria-label="Stream link"]');
  expect(field.element.value).toBe(stream('a'));
  expect(document.activeElement).toBe(field.element);
});
