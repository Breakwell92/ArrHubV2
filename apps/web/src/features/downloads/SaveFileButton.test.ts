import type { FileLinks, MediaFileId } from '@arrhub/contracts';
import { flushPromises, mount } from '@vue/test-utils';
import { expect, it, vi } from 'vitest';
import SaveFileButton from './SaveFileButton.vue';

const links = (expiresAt: string, signature: string): FileLinks => ({
  id: 'file-1' as MediaFileId,
  episodeIds: [],
  sizeBytes: 10,
  fileName: 'Film.mkv',
  streamUrl: `/api/files/file-1/stream?signature=${signature}`,
  downloadUrl: `/api/files/file-1/download?signature=${signature}`,
  expiresAt,
});
const later = new Date(Date.now() + 3_600_000).toISOString();

it('lets the browser follow the link while it works', async () => {
  const renew = vi.fn();
  const wrapper = mount(SaveFileButton, { props: { links: links(later, 'old'), renew } });
  const anchor = wrapper.get('a');
  expect(anchor.attributes('download')).toBe('Film.mkv');
  let prevented = false;
  anchor.element.addEventListener('click', (event) => {
    prevented = event.defaultPrevented;
    event.preventDefault();
  });
  await anchor.trigger('click');
  expect(prevented).toBe(false);
  expect(renew).not.toHaveBeenCalled();
  expect(wrapper.emitted('saved')).toHaveLength(1);
});

it('asks for new links when they have run out, then saves with those', async () => {
  const renewed = links(later, 'new');
  const renew = vi.fn().mockResolvedValue(renewed);
  const hrefs: string[] = [];
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
    this: HTMLAnchorElement,
  ) {
    hrefs.push(this.getAttribute('href') ?? '');
  });
  const wrapper = mount(SaveFileButton, {
    props: { links: links(new Date(Date.now() - 1000).toISOString(), 'old'), renew },
  });
  await wrapper.get('a').trigger('click');
  await flushPromises();
  expect(renew).toHaveBeenCalledOnce();
  expect(hrefs).toEqual(['/api/files/file-1/download?signature=new']);
  expect(wrapper.emitted('saved')).toHaveLength(1);
});
