import type { ServerEvent } from '@arrhub/contracts';
import { flushPromises } from '@vue/test-utils';
import { HttpResponse, http } from 'msw';
import { expect, it, vi } from 'vitest';
import { api } from '@/api';
import { titleNamed, useTestApp, waitFor } from '../../../mock/test-app';

const { open, server, tick } = useTestApp();

/** The download screen of an anime episode with English and Japanese audio. */
const openEpisode = async () => {
  let send: (event: ServerEvent) => void = () => undefined;
  vi.spyOn(api, 'subscribe').mockImplementation((onEvent) => {
    send = onEvent;
    return () => undefined;
  });
  const { files } = await titleNamed('Frieren');
  const file = files[0];
  if (!file) throw new Error('no file');
  const { wrapper } = await open(`/download/${file.id}`);
  await waitFor(() => wrapper.find('[data-testid="smaller-copy"]').exists());
  const emit = async (event: ServerEvent) => {
    send(event);
    await flushPromises();
  };
  return { wrapper, file, emit };
};

it('offers the original or a smaller copy, with estimated sizes', async () => {
  const { wrapper } = await openEpisode();
  await waitFor(() => wrapper.find('[data-height="720"]').exists());
  const card = wrapper.get('[data-testid="smaller-copy"]');
  expect(card.get('[data-height="720"]').text()).toMatch(/^720p, about \d+(\.\d)? MB$/);
  expect(card.get('[data-height="1080"]').text()).toMatch(/^1080p, about \d+(\.\d)? MB$/);
  expect(card.text()).toContain('Sizes are estimates. The original is');
  // The original is still there to save as it is.
  expect(wrapper.get('a[download]').attributes('href')).toMatch(/\/download\?signature=/);
  const sounds = card.findAll('#copy-audio option').map((option) => option.text());
  expect(sounds).toEqual(['English · Stereo AAC', 'Japanese · Stereo AAC']);
});

it('makes a copy, shows its progress, and then saves it', async () => {
  const { wrapper, file, emit } = await openEpisode();
  await waitFor(() => wrapper.find('[data-height="1080"]').exists());
  await wrapper.get('[data-height="1080"]').trigger('click');
  await wrapper.get('#copy-audio').setValue('2');
  const make = wrapper.findAll('button').find((button) => button.text() === 'Make a 1080p copy');
  if (!make) throw new Error('no button to make a 1080p copy');
  await make.trigger('click');
  await waitFor(() => wrapper.find('[data-copy]').exists());
  const status = () => wrapper.get('[data-testid="copy-status"]').text();
  expect(status()).toBe('Waiting for another copy to finish');
  const copyId = wrapper.get('[data-copy]').attributes('data-copy') ?? '';
  const copy = await api.copies.get({ params: { fileId: file.id, copyId } });
  expect(copy).toMatchObject({ height: 1080, audioTrack: 2 });

  tick();
  await emit({
    type: 'copy_progress',
    fileId: file.id,
    copyId: copy.id,
    status: 'converting',
    progress: 0.1,
  });
  expect(status()).toBe('Converting, 10%');
  expect(wrapper.get('[role="progressbar"]').attributes('aria-valuenow')).toBe('10');

  for (let count = 0; count < 9; count += 1) tick();
  await emit({
    type: 'copy_progress',
    fileId: file.id,
    copyId: copy.id,
    status: 'ready',
    progress: 1,
  });
  await waitFor(() => status().startsWith('Ready'));
  const save = wrapper.get('[data-copy] a[download]');
  expect(save.text()).toBe('Save the smaller copy');
  expect(save.attributes('href')).toMatch(
    new RegExp(`^/api/files/${file.id}/copies/${copy.id}/download\\?signature=`),
  );
  expect(save.attributes('download')).toMatch(/\(1080p\)\.mp4$/);

  const remove = wrapper.findAll('[data-copy] button').find((button) => button.text() === 'Remove');
  await remove?.trigger('click');
  await waitFor(() => !wrapper.find('[data-copy]').exists());
});

it('cancels a copy being made', async () => {
  const { wrapper } = await openEpisode();
  await waitFor(() => wrapper.find('[data-height="720"]').exists());
  const make = wrapper.findAll('button').find((button) => button.text() === 'Make a 720p copy');
  await make?.trigger('click');
  await waitFor(() => wrapper.find('[data-copy]').exists());
  const cancel = wrapper.findAll('[data-copy] button').find((button) => button.text() === 'Cancel');
  await cancel?.trigger('click');
  await waitFor(() => !wrapper.find('[data-copy]').exists());
});

it('says when the server has no ffmpeg, and still offers the original', async () => {
  server.use(
    http.get('/api/files/:fileId/copies', () =>
      HttpResponse.json(
        { type: 'about:blank', title: 'ffmpeg is not installed', status: 503 },
        { status: 503, headers: { 'Content-Type': 'application/problem+json' } },
      ),
    ),
  );
  const { wrapper } = await openEpisode();
  await waitFor(() => wrapper.find('[data-testid="copy-unavailable"]').exists());
  expect(wrapper.get('[data-testid="copy-unavailable"]').text()).toBe(
    'Smaller copies need ffmpeg on the server',
  );
  expect(wrapper.find('a[download]').exists()).toBe(true);
});
