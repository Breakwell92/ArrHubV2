import { ApiError } from '@arrhub/contracts/client';
import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, expect, it, vi } from 'vitest';
import CopyMagnetButton from './CopyMagnetButton.vue';

const link = 'magnet:?xt=urn:btih:c12fe1c06bba254a9dc9f519b335aa7c1367a88a&dn=Heat';
const releaseName = 'Heat.1995.1080p.BluRay.x264-GRP';
afterEach(() => vi.unstubAllGlobals());

const press = async (given: string | (() => Promise<string>)) => {
  const wrapper = mount(CopyMagnetButton, { props: { releaseName, link: given } });
  expect(wrapper.get('button').text()).toBe('Copy magnet link');
  await wrapper.get('button').trigger('click');
  await flushPromises();
  return wrapper;
};

it('copies the link and says so', async () => {
  const writeText = vi.fn(() => Promise.resolve());
  vi.stubGlobal('navigator', { clipboard: { writeText } });
  const wrapper = await press(link);
  expect(writeText).toHaveBeenCalledWith(link);
  expect(wrapper.get('button').text()).toBe('Copied');
  expect(wrapper.find('input').exists()).toBe(false);
});

it('hands the clipboard a link still on its way, as Safari needs', async () => {
  const items: Record<string, Promise<Blob>>[] = [];
  const Item = vi.fn(function (item: Record<string, Promise<Blob>>) {
    items.push(item);
  });
  const write = vi.fn(async () => {
    await items[0]?.['text/plain'];
  });
  vi.stubGlobal('ClipboardItem', Item);
  vi.stubGlobal('navigator', { clipboard: { write, writeText: vi.fn() } });
  const wrapper = mount(CopyMagnetButton, {
    props: { releaseName, link: () => new Promise<string>((done) => setTimeout(done, 5, link)) },
  });
  void wrapper.get('button').trigger('click');
  expect(write).toHaveBeenCalledTimes(1);
  await vi.waitFor(() => {
    expect(wrapper.get('button').text()).toBe('Copied');
  });
  expect((await items[0]?.['text/plain'])?.size).toBe(link.length);
});

it('shows the link to copy by hand when there is no clipboard', async () => {
  vi.stubGlobal('navigator', {});
  const wrapper = await press(() => Promise.resolve(link));
  expect(wrapper.get('input').element.value).toBe(link);
  expect(wrapper.get('button').text()).toBe('Copy magnet link');
});

it('says why there is no link', async () => {
  vi.stubGlobal('navigator', {});
  const title = 'The indexer did not answer';
  const wrapper = await press(() =>
    Promise.reject(new ApiError({ type: 'about:blank', title, status: 502 })),
  );
  expect(wrapper.get('[role=alert]').text()).toBe(title);
  expect(wrapper.find('input').exists()).toBe(false);
});
