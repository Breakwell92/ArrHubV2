import { HttpResponse, http } from 'msw';
import { expect, it, vi } from 'vitest';
import { titleNamed, useTestApp, waitFor } from '../../../mock/test-app';

const { open, server } = useTestApp();

const problem = (status: number, title: string) =>
  HttpResponse.json(
    { type: 'about:blank', title, status },
    { status, headers: { 'Content-Type': 'application/problem+json' } },
  );

/** An episode with two audio languages and subtitles, which a browser can play. */
const frierenFile = async () => {
  const title = await titleNamed('Frieren');
  const file = title.files.find((entry) => (entry.verdict?.audioLanguages.length ?? 0) > 1);
  if (!file) throw new Error('no dual-audio file');
  return file;
};

it('plays the file from its stream link, with audio and subtitle choice', async () => {
  const file = await frierenFile();
  const { wrapper } = await open(`/play/${file.id}`);
  await waitFor(() => wrapper.find('video').exists());
  const video = wrapper.get('video');
  expect(video.attributes('src')).toMatch(new RegExp(`^/api/files/${file.id}/stream\\?signature=`));
  expect(wrapper.get('h1').text()).toMatch(/Frieren.*\.mkv$/);
  expect(document.title).toMatch(/Frieren.*\.mkv · ArrHub$/);

  const audio = wrapper.get<HTMLSelectElement>('#player-audio');
  const options = [...audio.element.options].map((option) => option.text.trim());
  expect(options[0]).toMatch(/^English · Stereo AAC/);
  expect(options[1]).toMatch(/^Japanese/);
  // jsdom, like Chrome and Firefox, lists no audio tracks, so the choice says what to do instead.
  expect(audio.element.disabled).toBe(true);
  expect(wrapper.text()).toContain('This browser plays the first track');
  const subtitles = wrapper.get<HTMLSelectElement>('#player-subtitles');
  expect(subtitles.element.options[0]?.text.trim()).toBe('Off');

  expect(wrapper.get('a[href$="/download/' + file.id + '"]').text()).toContain('Download');
  expect(wrapper.get('[data-testid="speed-note"]').text()).toContain('Tailscale');
});

it('offers download only, with the reason, for a file browsers cannot play', async () => {
  const dune = await titleNamed('Dune');
  const file = dune.files[0];
  if (!file) throw new Error('no file');
  const { wrapper } = await open(`/play/${file.id}`);
  await waitFor(() => wrapper.find('[data-testid="download-only"]').exists());
  const card = wrapper.get('[data-testid="download-only"]');
  expect(card.text()).toContain('Download only');
  expect(card.text()).toContain('TrueHD audio');
  expect(card.get('a[download]').attributes('href')).toContain(`/api/files/${file.id}/download`);
  expect(wrapper.find('video').exists()).toBe(false);

  const tryAnyway = card.findAll('button').find((button) => button.text() === 'Try playing anyway');
  await tryAnyway?.trigger('click');
  await waitFor(() => wrapper.find('video').exists());
});

it('still plays, with a note, when the server has no ffprobe', async () => {
  server.use(http.get('/api/files/:fileId/info', () => problem(503, 'ffprobe is not installed')));
  const file = await frierenFile();
  const { wrapper } = await open(`/play/${file.id}`);
  await waitFor(() => wrapper.find('video').exists());
  expect(wrapper.text()).toContain("ffprobe isn't installed on the server");
  expect(wrapper.find('#player-audio').exists()).toBe(false);
});

it('still tries to play a file the server could not read', async () => {
  server.use(http.get('/api/files/:fileId/info', () => problem(422, 'Unreadable')));
  const file = await frierenFile();
  const { wrapper } = await open(`/play/${file.id}`);
  await waitFor(() => wrapper.text().includes("ArrHub couldn't read this file"));
  expect(wrapper.find('video').exists()).toBe(true);
});

it('asks for new links when they run out while watching', async () => {
  let calls = 0;
  server.use(
    http.post('/api/files/:fileId/links', ({ params }) => {
      calls += 1;
      const signature = calls === 1 ? 'first' : 'second';
      const expiresAt = new Date(Date.now() + (calls === 1 ? -1000 : 3_600_000)).toISOString();
      const fileId = String(params['fileId']);
      return HttpResponse.json(
        {
          id: fileId,
          episodeIds: [],
          sizeBytes: 100,
          fileName: 'Episode.mkv',
          streamUrl: `/api/files/${fileId}/stream?signature=${signature}`,
          downloadUrl: `/api/files/${fileId}/download?signature=${signature}`,
          expiresAt,
        },
        { status: 201 },
      );
    }),
  );
  const file = await frierenFile();
  const { wrapper } = await open(`/play/${file.id}`);
  await waitFor(() => wrapper.find('video').exists());
  const video = wrapper.get('video');
  expect(video.attributes('src')).toContain('signature=first');
  await video.trigger('error');
  await waitFor(() => wrapper.get('video').attributes('src')?.includes('signature=second'));
  expect(wrapper.text()).not.toContain("This browser couldn't play the file");
});

it('says when the browser cannot play it, and the links are fine', async () => {
  const file = await frierenFile();
  const { wrapper } = await open(`/play/${file.id}`);
  await waitFor(() => wrapper.find('video').exists());
  const video = wrapper.get('video');
  await video.trigger('error');
  await waitFor(() => wrapper.text().includes("This browser couldn't play the file"));
});

it('says when the file is gone', async () => {
  const { wrapper } = await open('/play/00000000-0000-4000-8000-0000000000ff');
  await waitFor(() => wrapper.text().includes("This file isn't in the library"));
});

it('shows the English subtitle file beside a file without English audio', async () => {
  const title = await titleNamed('Frieren');
  const file = title.files.find(({ verdict }) => verdict?.audioLanguages.join() === 'ja');
  if (!file) throw new Error('no file in Japanese only');
  const fileName = 'Frieren - 06.en.srt';
  server.use(
    http.get('/api/subtitles/files/:fileId', () =>
      HttpResponse.json({
        fileId: file.id,
        english: 'beside',
        needed: false,
        sidecars: [
          { fileName, language: 'en', forced: false, hearingImpaired: false, playable: true },
          {
            fileName: 'Frieren - 06.en.ass',
            forced: false,
            hearingImpaired: false,
            playable: false,
          },
        ],
      }),
    ),
    http.get('/api/subtitles/files/:fileId/sidecars/:fileName', ({ params }) =>
      HttpResponse.json({
        fileName: params.fileName,
        language: 'en',
        vtt: 'WEBVTT\n\n00:00:01.000 --> 00:00:02.000\nHello.\n',
      }),
    ),
  );
  // jsdom has no blob URLs.
  vi.stubGlobal(
    'URL',
    Object.assign(URL, {
      createObjectURL: () => 'blob:subtitles',
      revokeObjectURL: () => undefined,
    }),
  );
  const { wrapper } = await open(`/play/${file.id}`);
  await waitFor(() => wrapper.find('video track').exists());
  // Only the one the player can show.
  expect(wrapper.findAll('video track')).toHaveLength(1);
  expect(wrapper.get('video track').attributes()).toMatchObject({
    kind: 'subtitles',
    src: 'blob:subtitles',
    srclang: 'en',
    label: 'English · Subtitle file',
    'data-file-name': fileName,
  });
  const subtitles = wrapper.get<HTMLSelectElement>('#player-subtitles');
  await waitFor(() => subtitles.element.value === `file:${fileName}`);
  expect(subtitles.element.disabled).toBe(false);

  await subtitles.setValue('-1');
  expect(subtitles.element.value).toBe('-1');
});
