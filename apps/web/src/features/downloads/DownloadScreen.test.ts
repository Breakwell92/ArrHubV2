import { HttpResponse, http } from 'msw';
import { expect, it, vi } from 'vitest';
import { titleNamed, useTestApp, waitFor } from '../../../mock/test-app';

const { open, server } = useTestApp();

const severance = async () => {
  const title = await titleNamed('Severance');
  const firstSeason = title.seasons.find((season) => season.seasonNumber === 1);
  const episodes = title.episodes.filter((episode) => episode.seasonId === firstSeason?.id);
  const files = title.files.filter((file) =>
    episodes.some((episode) => file.episodeIds.includes(episode.id)),
  );
  if (!firstSeason) throw new Error('no season 1');
  return { season: firstSeason, files };
};

it('saves a file with a download link, with the note on speed', async () => {
  const { files } = await severance();
  const file = files[0];
  if (!file) throw new Error('no file');
  const { wrapper } = await open(`/download/${file.id}`);
  await waitFor(() => wrapper.find('[data-testid="file-name"]').exists());
  expect(wrapper.get('[data-testid="file-name"]').text()).toMatch(/Severance S01E0\d\.mkv/);
  const link = wrapper.get('a[download]');
  expect(link.attributes('href')).toMatch(
    new RegExp(`^/api/files/${file.id}/download\\?signature=`),
  );
  expect(wrapper.get('[data-testid="speed-note"]').text()).toContain('Tailscale');
  expect(wrapper.text()).toContain('Safari asks before saving each file');

  link.element.addEventListener('click', (event) => {
    event.preventDefault();
  });
  await link.trigger('click');
  await waitFor(() => wrapper.text().includes('Handed to your browser'));
});

it('says when the file is gone', async () => {
  const { wrapper } = await open('/download/00000000-0000-4000-8000-0000000000ff');
  await waitFor(() => wrapper.text().includes("This file isn't in the library"));
});

it('saves a season one file after another, counting them', async () => {
  const { season, files } = await severance();
  const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);
  const { wrapper } = await open(`/download/seasons/${season.id}?name=Severance%20Season%201`);
  await waitFor(() => wrapper.findAll('[data-season-file]').length === files.length);
  expect(wrapper.get('h1').text()).toBe('Save Severance Season 1 to this device');
  expect(wrapper.get('[data-testid="season-progress"]').text()).toContain('none started yet');

  // One file now, to show it can be done by hand too.
  const first = wrapper.findAll('[data-season-file]')[0];
  await first?.get('button').trigger('click');
  await waitFor(() => wrapper.text().includes(`File 1 of ${String(files.length)} started`));
  expect(click).toHaveBeenCalledTimes(1);

  const carryOn = wrapper.findAll('button').find((button) => button.text() === 'Carry on');
  expect(carryOn).toBeDefined();
  expect(wrapper.findAll('button').some((button) => button.text() === 'Start again')).toBe(true);
});

it('says when the season links do not load', async () => {
  server.use(
    http.post('/api/files/seasons/:seasonId/links', () =>
      HttpResponse.json(
        { type: 'about:blank', title: 'Server error', status: 500 },
        { status: 500, headers: { 'Content-Type': 'application/problem+json' } },
      ),
    ),
  );
  const { season } = await severance();
  const { wrapper } = await open(`/download/seasons/${season.id}`);
  await waitFor(() => wrapper.text().includes("The season's links didn't load"));
});

it('plays a whole season in VLC from one playlist, on a computer', async () => {
  const { season, files } = await severance();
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
  const { wrapper } = await open(`/download/seasons/${season.id}?name=Severance%20Season%201`);
  await waitFor(() => wrapper.findAll('[data-season-file]').length === files.length);
  const play = wrapper.findAll('button').find((button) => button.text() === 'Play season in VLC');
  await play?.trigger('click');
  await waitFor(() => texts.length === 1);
  vi.unstubAllGlobals();
  expect(names).toEqual(['Severance Season 1.m3u']);
  const lines = texts[0]?.trim().split('\n') ?? [];
  expect(lines[0]).toBe('#EXTM3U');
  expect(lines.filter((line) => line.startsWith('#EXTINF'))).toHaveLength(files.length);
  expect(lines[1]).toBe('#EXTINF:-1,Severance S01E01.mkv');
  expect(lines[2]).toMatch(/^http:\/\/localhost(:\d+)?\/api\/files\/.+\/stream\?signature=/);
  // Nothing is handed to the downloads list as started: VLC streams instead.
  expect(wrapper.get('[data-testid="season-progress"]').text()).toContain('none started yet');
});
