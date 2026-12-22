import type { FileLinks, MediaFileId, TitleId } from '@arrhub/contracts';
import { flushPromises } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { titleNamed, useTestApp, waitFor } from '../../../mock/test-app';
import { useMusicPlayer } from './player-store';

// jsdom has no sound. This keeps what the player asked for, and the test plays the browser's part.
let sounds: HTMLAudioElement[] = [];
const sound = () => {
  const last = sounds.at(-1);
  if (!last) throw new Error('Nothing has played');
  return last;
};
const send = (type: string) => sound().dispatchEvent(new Event(type));

beforeEach(() => {
  sounds = [];
  const media = HTMLMediaElement.prototype;
  vi.spyOn(media, 'play').mockImplementation(function (this: HTMLAudioElement) {
    if (!sounds.includes(this)) sounds.push(this);
    this.dispatchEvent(new Event('play'));
    return Promise.resolve();
  });
  vi.spyOn(media, 'pause').mockImplementation(function (this: HTMLAudioElement) {
    this.dispatchEvent(new Event('pause'));
  });
  vi.spyOn(media, 'load').mockReturnValue(undefined);
});
afterEach(() => {
  vi.restoreAllMocks();
});

const hour = 3_600_000;
const link = (id: string, lasts = 6 * hour, version = '') =>
  ({
    id,
    streamUrl: `/stream/${id}${version}`,
    expiresAt: new Date(Date.now() + lasts).toISOString(),
  }) as unknown as FileLinks;
const queueWith = (loadLinks: () => Promise<FileLinks[]>) => ({
  titleId: 't' as TitleId,
  album: 'Album',
  tracks: ['a', 'b'].map((id) => ({ fileId: id as MediaFileId, name: id })),
  loadLinks,
});

describe('the player', () => {
  beforeEach(() => {
    setActivePinia(createPinia());
  });

  it('starts within the tap when it has the links, and goes on to the next track', () => {
    const loadLinks = vi.fn(() => Promise.resolve([]));
    const player = useMusicPlayer();
    player.play(queueWith(loadLinks), 'a' as MediaFileId, [link('a'), link('b')]);
    expect(sound().getAttribute('src')).toBe('/stream/a');
    expect(player.playing).toBe(true);
    send('ended');
    expect(sound().getAttribute('src')).toBe('/stream/b');
    expect(player.hasNext).toBe(false);
    send('ended');
    expect(player.track?.name).toBe('b');
    expect(loadLinks).not.toHaveBeenCalled();
    player.close();
    expect(player.queue).toBeUndefined();
    expect(sound().hasAttribute('src')).toBe(false);
  });

  it('gets new links when they have run out, and carries on from the same place', async () => {
    const loadLinks = vi.fn(() => Promise.resolve([link('a', 6 * hour, '-new')]));
    const player = useMusicPlayer();
    player.play(queueWith(loadLinks), 'a' as MediaFileId, [link('a', 2 * hour)]);
    send('loadedmetadata');
    player.seek(42);
    player.toggle();
    expect(player.playing).toBe(false);
    vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 3 * hour);
    player.toggle();
    await flushPromises();
    expect(sound().getAttribute('src')).toBe('/stream/a-new');
    expect(player.position).toBe(42);
    send('loadedmetadata');
    expect(sound().currentTime).toBe(42);
  });

  it('says when a track cannot be played or reached', async () => {
    const player = useMusicPlayer();
    player.play(
      queueWith(() => Promise.resolve([])),
      'a' as MediaFileId,
      [link('a')],
    );
    send('error');
    expect([player.playing, player.error]).toEqual([false, "This track couldn't be played here"]);
    player.next();
    await flushPromises();
    expect(player.error).toBe('This track is no longer in the library');
    player.play(
      queueWith(() => Promise.reject(new Error('Offline'))),
      'b' as MediaFileId,
    );
    await flushPromises();
    expect(player.error).toBe('Offline');
  });

  it('makes way for a video', () => {
    const player = useMusicPlayer();
    player.play(
      queueWith(() => Promise.resolve([])),
      'a' as MediaFileId,
      [link('a')],
    );
    const video = document.createElement('video');
    document.body.append(video);
    video.dispatchEvent(new Event('play'));
    expect(player.playing).toBe(false);
    video.remove();
  });
});

describe('an album', () => {
  const { open } = useTestApp();

  it('plays from the album, and keeps playing on other screens until closed', async () => {
    const { id } = await titleNamed('Static Bloom');
    const { wrapper, router } = await open(`/music/albums/${id}`);
    const row = await waitFor(() => {
      const found = wrapper.find('button[aria-label="Play Overture in Grey"]');
      return found.exists() ? found : undefined;
    });
    // Only downloaded tracks can be played or saved.
    expect(wrapper.findAll('[aria-label="Tracks"] button[aria-label^="Play "]')).toHaveLength(2);
    expect(wrapper.findAll('[aria-label="Tracks"] button[aria-label^="Download "]')).toHaveLength(
      2,
    );
    await row.trigger('click');
    await flushPromises();
    const bar = () => wrapper.find('[aria-label="Music player"]');
    expect(bar().text()).toContain('Overture in Grey');
    expect(bar().text()).toContain('The Paper Lanterns');
    expect(sound().getAttribute('src')).toMatch(/^\/api\/files\/.*\/stream\?signature=/);

    await router.push('/music');
    await flushPromises();
    await bar().get('[aria-label="Pause"]').trigger('click');
    expect(bar().find('[aria-label="Play"]').exists()).toBe(true);
    await bar().get('[aria-label="Close the player"]').trigger('click');
    expect(bar().exists()).toBe(false);
  });

  it('saves the album as one ZIP, and one track by itself', async () => {
    const saved: string[] = [];
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
      this: HTMLAnchorElement,
    ) {
      saved.push(`${this.download} ${this.getAttribute('href') ?? ''}`);
    });
    const { id } = await titleNamed('Static Bloom');
    const { wrapper } = await open(`/music/albums/${id}`);
    const album = await waitFor(() =>
      wrapper.findAll('button').find((button) => button.text() === 'Download'),
    );
    await album.trigger('click');
    await waitFor(() => saved.length === 1);
    expect(saved[0]).toMatch(/^Static Bloom \(\d{4}\)\.zip \/api\/files\/albums\//);
    await wrapper.get('button[aria-label="Download Overture in Grey"]').trigger('click');
    await waitFor(() => saved.length === 2);
    expect(saved[1]).toMatch(/^01 - Overture in Grey\.flac \/api\/files\//);
  });
});
