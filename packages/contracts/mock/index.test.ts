import {
  type ChatEvent,
  ChatEventSchema,
  type LibraryTitle,
  type Route,
  routes,
  type Search,
  type ServerEvent,
  ServerEventSchema,
} from '@arrhub/contracts';
import { ApiError, createClient } from '@arrhub/contracts/client';
import { setupServer } from 'msw/node';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { createMockApi, type MockApi } from './index.js';
import { id } from './seed.js';

const baseUrl = 'http://arrhub.test';
const server = setupServer();
let mock: MockApi;
const client = createClient({ baseUrl, token: 'mock-device-token' });

const use = (next: MockApi) => {
  mock = next;
  server.resetHandlers(...mock.handlers);
};

beforeEach(() => {
  server.listen({ onUnhandledFrame: 'error' });
  use(createMockApi({ tickMs: 0 }));
});
afterEach(() => {
  mock.stop();
  server.close();
});

const problemOf = async (call: Promise<unknown>) => {
  const error = await call.then(
    () => undefined,
    (reason: unknown) => reason,
  );
  expect(error).toBeInstanceOf(ApiError);
  return (error as ApiError).problem;
};

const frieren = id('title', 7);

/** Sends a chat message and reads the whole stream. `onEvent` can answer as events come. */
const chat = async (
  message: string,
  conversationId?: string,
  onEvent: (event: ChatEvent) => void = () => undefined,
) => {
  const response = await fetch(`${baseUrl}${routes.chat.send.path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ message, ...(conversationId && { conversationId }) }),
  });
  expect(response.headers.get('content-type')).toBe('text/event-stream');
  const events: ChatEvent[] = [];
  const reader = response.body?.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  for (;;) {
    const read = await reader?.read();
    if (!read || read.done) break;
    buffer += decoder.decode(read.value as Uint8Array, { stream: true });
    const parts = buffer.split('\n\n');
    buffer = parts.pop() ?? '';
    for (const part of parts) {
      const event = ChatEventSchema.parse(JSON.parse(part.replace(/^data: /, '')));
      events.push(event);
      onEvent(event);
    }
  }
  return events;
};

describe('the mock', () => {
  // A response that breaks its schema turns into a 500, so a 200 here means the data is valid.
  it('answers every GET with data that fits its schema', async () => {
    const values: Record<string, string> = {
      titleId: frieren,
      fileId: id('file', 1000),
      fileName: 'Film.en.srt',
      platform: 'windows',
      imageId: 'title-7',
      searchId: (await client.search.start({ body: { titleId: frieren } })).id,
      handle:
        (await client.discovery.findCandidates({ body: { query: 'e', mediaType: 'film' } }))
          .candidates[0]?.handle ?? '',
      conversationId: z
        .object({ conversationId: z.string() })
        .parse((await chat('hello')).find(({ type }) => type === 'start')).conversationId,
      copyId: (
        await client.copies.start({
          params: { fileId: id('file', 1000) },
          body: { height: 720, audioTrack: 1 },
        })
      ).id,
      artistId: (
        await client.music.addArtist({
          body: { musicbrainzId: 'a74b1b7f-71a5-4011-9441-d0b5e4122711' },
        })
      ).id,
    };
    const queries: Record<string, string> = {
      [routes.music.lookupArtists.path]: '?text=radio',
      [routes.music.lookupTracks.path]: '?text=paper',
      [routes.calendar.list.path]: '?from=2000-01-01&to=2100-01-01&pageSize=200',
      [routes.metadata.search.path]: '?query=e',
      [routes.libraryImport.unmapped.path]: '?mediaType=film',
      [routes.files.stream.path]: '?signature=mock-signature',
      [routes.files.download.path]: '?signature=mock-signature',
      [routes.files.downloadAlbum.path]: '?signature=mock-signature',
      [routes.files.downloadGame.path]: '?signature=mock-signature',
      [routes.copies.download.path]: '?signature=mock-signature',
    };
    // The copy is made, so it can be saved.
    for (let count = 0; count < 10; count += 1) mock.tick();
    const gets = Object.values(routes)
      .flatMap((group) => Object.values<Route>(group))
      .filter((route) => route.method === 'GET' && route.path !== routes.events.stream.path);
    // Routes whose parameters differ from one to the next.
    const paths: Record<string, string> = {
      [routes.metadata.details.path]: '/api/discover/details/tmdb/film/329865',
      [routes.metadata.person.path]: '/api/discover/people/tmdb/700001',
    };
    for (const route of gets) {
      const path =
        paths[route.path] ?? route.path.replace(/:(\w+)/g, (_, name: string) => values[name] ?? '');
      const response = await fetch(`${baseUrl}${path}${queries[route.path] ?? ''}`);
      expect(response.status, `${path}: ${await response.text()}`).toBe(200);
    }
  });

  it('has anime with mixed dub results', async () => {
    const { files } = await client.library.get({ params: { titleId: frieren } });
    expect(files.map((file) => file.verdict?.audioLanguages)).toEqual([
      ['en', 'ja'],
      ['en', 'ja'],
      ['ja'],
      ['en', 'ja'],
      ['ja'],
    ]);
  });

  it('warns when a title has no media folder, and resolves that once each type has one', async () => {
    const { results } = await client.metadata.search({ query: { query: 'arrival' } });
    const [arrival] = results;
    if (!arrival) throw new Error('no result');
    const { mediaFolders } = await client.settings.get();
    await client.settings.update({
      body: { mediaFolders: mediaFolders.filter(({ mediaType }) => mediaType !== 'film') },
    });
    const body = { mediaType: arrival.mediaType, externalIds: arrival.externalIds };
    const added = await client.library.add({ body });
    expect(added.warning).toBe('no_media_folder');
    expect(added.rootFolder).toBeUndefined();

    const missing = () =>
      client.attention.list({ query: { resolved: false, kind: ['media_folder_missing'] } });
    expect((await missing()).total).toBe(1);
    await client.settings.update({ body: { mediaFolders } });
    expect((await missing()).total).toBe(0);
  });

  it('filters, sorts and pages', async () => {
    const list = await client.library.list({
      query: { mediaType: ['film', 'anime'], sort: '-year', pageSize: 2 },
    });
    expect(list.total).toBe(8);
    expect(list.items).toHaveLength(2);
    expect(list.items[0]?.title).toBe('A Film Out Next Week');
    const titles = (items: LibraryTitle[]) => items.map((item) => item.title);
    const found = await client.library.list({ query: { search: 'DUNE', status: ['downloaded'] } });
    expect(titles(found.items)).toEqual(['Dune: Part Two']);
  });

  it('adds a title once, with the defaults for its type', async () => {
    const { results } = await client.metadata.search({ query: { query: 'arrival' } });
    const [arrival] = results;
    if (!arrival) throw new Error('no result');
    const body = { mediaType: arrival.mediaType, externalIds: arrival.externalIds };
    const added = await client.library.add({ body });
    expect(added).toMatchObject({
      title: 'Arrival',
      monitored: true,
      rootFolder: '/media/films',
      qualityProfileId: id('profile', 1),
      status: 'wanted',
    });
    expect(added.warning).toBeUndefined();
    expect(await problemOf(client.library.add({ body }))).toMatchObject({
      status: 409,
      type: 'urn:arrhub:problem:already-in-library',
    });
    await client.library.remove({ params: { titleId: added.id } });
    expect(await problemOf(client.library.get({ params: { titleId: added.id } }))).toEqual({
      type: 'about:blank',
      title: 'Not found',
      status: 404,
    });
  });

  it('says which input is wrong', async () => {
    const problem = await problemOf(
      client.downloadClient.update({ body: { baseUrl: 'ftp://nope' } }),
    );
    expect(problem.type).toBe('urn:arrhub:problem:validation-failed');
    expect(problem.errors?.map(({ path }) => path)).toEqual(['body.baseUrl']);
  });

  it('keeps a secret that is left out, and clears it on null', async () => {
    const changed = await client.downloadClient.update({ body: { username: 'dan' } });
    expect(changed).toMatchObject({ username: 'dan', hasPassword: true });
    const cleared = await client.downloadClient.update({
      body: { password: null, vpnInterface: null },
    });
    expect(cleared.hasPassword).toBe(false);
    expect(cleared).not.toHaveProperty('vpnInterface');
    const contained = await client.downloadClient.update({ body: { inContainer: true } });
    expect(contained.inContainer).toBe(true);

    const local = { apiKey: 'a-key' };
    expect((await client.ai.updateSettings({ body: { local } })).local?.hasApiKey).toBe(true);
    const renamed = await client.ai.updateSettings({ body: { local: { model: 'other' } } });
    expect(renamed.local).toMatchObject({ model: 'other', hasApiKey: true });
    const off = await client.ai.updateSettings({ body: { local: { apiKey: null } } });
    expect(off.local).toMatchObject({ model: 'other', hasApiKey: false });

    const params = { indexerId: id('indexer', 7) };
    const indexer = await client.indexers.update({ params, body: { priority: 2 } });
    expect(indexer).toMatchObject({ priority: 2, hasApiKey: true });
  });

  it('treats AI endpoints as the server does, and tests them without calling a model', async () => {
    const local = { baseUrl: 'http://127.0.0.1:11434/v1', apiKey: 'sk-test' };
    await client.ai.updateSettings({ body: { local } });
    // A new address drops the stored key, so it can't be sent somewhere else.
    const moved = await client.ai.updateSettings({
      body: { local: { baseUrl: 'http://model.invalid/v1' } },
    });
    expect(moved.local).toMatchObject({ baseUrl: 'http://model.invalid/v1', hasApiKey: false });
    expect(await client.ai.test({ body: { endpoint: 'local' } })).toEqual({
      ok: false,
      message: 'Could not reach model.invalid',
    });
    const changes = { baseUrl: 'http://127.0.0.1:11434/v1' };
    expect(await client.ai.test({ body: { endpoint: 'local', changes } })).toMatchObject({
      ok: true,
    });

    const refused = await problemOf(client.ai.updateSettings({ body: { fallback: 'frontier' } }));
    expect(refused.errors?.map(({ path }) => path)).toEqual(['body.frontier']);
    const frontier = { protocol: 'anthropic' as const };
    expect(await client.ai.test({ body: { endpoint: 'frontier', changes: frontier } })).toEqual({
      ok: false,
      message: 'The API key was refused',
    });
    const withKey = { ...frontier, apiKey: 'sk-test' };
    const saved = await client.ai.updateSettings({
      body: { fallback: 'frontier', frontier: withKey },
    });
    expect(saved.frontier).toMatchObject({ protocol: 'anthropic', hasApiKey: true });
    expect(await client.ai.test({ body: { endpoint: 'frontier' } })).toMatchObject({ ok: true });
  });

  it('shows a new MCP token once per rotation, and keeps only that there is one', async () => {
    expect(await client.ai.getMcp()).toMatchObject({ hasToken: false, homeNetworkOnly: true });
    const first = await client.ai.rotateMcpToken();
    const second = await client.ai.rotateMcpToken();
    expect(first.token).not.toBe(second.token);
    expect(await client.ai.getMcp()).toMatchObject({ hasToken: true, homeNetworkOnly: true });
  });

  it('fills an interactive search in as indexers answer', async () => {
    const { id: searchId } = await client.search.start({ body: { titleId: frieren } });
    const get = (): Promise<Search> => client.search.get({ params: { searchId } });
    expect(await get()).toMatchObject({ status: 'running', entries: [] });
    for (let count = 0; count < 5; count += 1) mock.tick();
    const partial = await get();
    expect(partial.status).toBe('running');
    expect(partial.releases.length).toBeGreaterThan(0);
    mock.tick();
    const done = await get();
    expect(done.status).toBe('done');
    expect(done.indexers.filter((indexer) => indexer.status === 'failed')).toHaveLength(1);
    expect(done.entries.map((entry) => entry.releaseId)).toEqual(
      [1, 2, 3].map((n) => id('release', n)),
    );
    expect(done.rejected.map(({ reason }) => reason).sort()).toEqual([
      'Japanese audio only',
      'Too big',
      'Wrong language',
    ]);
    expect(done.pick).toMatchObject({ releaseId: id('release', 1), pickedBy: 'ai' });
    const judged = done.releases.filter((release) => release.verdict);
    expect(judged.map((release) => release.languageMatch).sort()).toEqual([
      'match',
      'match',
      'match',
      'no_match',
      'no_match',
      'no_match',
    ]);

    const grab = await client.search.grab({ body: { searchId, releaseId: id('release', 1) } });
    const queue = await client.queue.list();
    expect(queue.items[0]?.grabId).toBe(grab.id);
  });

  it('imports a download whose import failed when asked to try again, once', async () => {
    const params = { downloadItemId: id('download', 5) };
    const before = (await client.queue.list()).items.find(
      (item) => item.id === params.downloadItemId,
    );
    expect(before?.importResult).toMatchObject({ status: 'failed' });
    expect(before?.error).toMatch(/^Import failed: /);

    const after = await client.queue.retryImport({ params });
    expect(after).toMatchObject({ status: 'imported', importResult: { status: 'imported' } });
    expect(after).not.toHaveProperty('error');
    expect((await problemOf(client.queue.retryImport({ params }))).status).toBe(409);
    const downloading = { downloadItemId: id('download', 1) };
    expect((await problemOf(client.queue.retryImport({ params: downloading }))).status).toBe(409);
  });

  it('resolves an attention item once, with an action it allows', async () => {
    const params = { attentionItemId: id('attention', 1) };
    const act = (action: 'keep_anyway' | 'wait_for_match') =>
      client.attention.act({ params, body: { action } });
    expect((await problemOf(act('keep_anyway'))).status).toBe(400);
    expect((await act('wait_for_match')).resolved).toBe(true);
    expect((await problemOf(act('wait_for_match'))).type).toBe(
      'urn:arrhub:problem:already-resolved',
    );
  });

  it('has one open item of each kind to show, with the offers each needs', async () => {
    const open = await client.attention.list({ query: { resolved: false } });
    expect(new Set(open.items.map((item) => item.kind))).toEqual(
      new Set([
        'nothing_meets_requirements',
        'ai_unreachable',
        'low_confidence',
        'approval_required',
        'failed_check',
        'vpn_check_failed',
        'indexer_failing',
        'disk_space_low',
        'library_mismatch',
        'media_folder_missing',
        'hard_links_unavailable',
      ]),
    );
    const of = (kind: string) => open.items.find((item) => item.kind === kind);
    expect(of('nothing_meets_requirements')?.offers).toHaveLength(2);
    expect(of('nothing_meets_requirements')?.message).toMatch(/The nearest are offered\. .+\.$/);
    const unreachable = of('ai_unreachable');
    expect(unreachable?.offers).toHaveLength(10);
    for (const offer of unreachable?.offers ?? []) {
      expect(unreachable?.releases.map((release) => release.id)).toContain(offer.releaseId);
    }
  });

  it('answers an action with the item resolved, and keeps it open when the action fails', async () => {
    const failedCheck = { attentionItemId: id('attention', 7) };
    const kept = await problemOf(
      client.attention.act({ params: failedCheck, body: { action: 'keep_anyway' } }),
    );
    expect(kept.status).toBe(409);
    const notOffered = await problemOf(
      client.attention.act({
        params: { attentionItemId: id('attention', 6) },
        body: { action: 'grab', releaseId: id('release', 1) },
      }),
    );
    expect(notOffered.status).toBe(404);
    const again = await client.attention.act({
      params: failedCheck,
      body: { action: 'search_again' },
    });
    expect(again.resolved).toBe(true);
    expect(again.resolvedAt).toBeDefined();
  });

  it('signs people in, and lets an invite work once', async () => {
    const device = { name: 'Phone' };
    expect(await client.session.get()).toEqual({ role: 'admin', canDownload: true });
    const signIn = (password: string) =>
      client.session.signIn({ body: { name: 'Sam', password, device } });
    expect((await problemOf(signIn('wrong'))).status).toBe(401);
    expect(await signIn('mock-password')).toMatchObject({
      role: 'member',
      member: { name: 'Sam' },
    });
    const accept = () =>
      client.session.acceptInvite({
        body: { secret: 'mock-invite', password: 'long enough', device },
      });
    expect(await accept()).toMatchObject({ role: 'member', member: { joined: true } });
    expect((await problemOf(accept())).status).toBe(404);
  });

  it('asks for a token when told to, but not for its health', async () => {
    use(createMockApi({ tickMs: 0, requireAuth: true }));
    const stranger = createClient({ baseUrl });
    expect((await problemOf(stranger.library.list())).status).toBe(401);
    expect(await stranger.system.health()).toEqual({ status: 'ok' });
    expect((await client.library.list()).total).toBe(16);
  });

  it('says whether ffmpeg and ffprobe run', async () => {
    expect((await client.system.status()).tools).toEqual({
      ffmpeg: { ok: true },
      ffprobe: { ok: true },
    });
  });

  it('checks the Tailscale address only once there is one', async () => {
    expect((await client.system.status()).tailscale).toEqual({ ok: true });
    await client.settings.update({ body: { addresses: { tailscale: null } } });
    expect(await client.system.status()).not.toHaveProperty('tailscale');
  });

  it('serves ranges of a file to signed links only', async () => {
    const { streamUrl } = await client.files.createLinks({
      params: { fileId: id('file', 1000) },
    });
    const part = await fetch(client.url(streamUrl), { headers: { Range: 'bytes=10-19' } });
    expect(part.status).toBe(206);
    expect(part.headers.get('content-range')).toBe('bytes 10-19/65536');
    expect(new Uint8Array(await part.arrayBuffer())).toEqual(
      new Uint8Array([10, 11, 12, 13, 14, 15, 16, 17, 18, 19]),
    );
    const beyond = await fetch(client.url(streamUrl), { headers: { Range: 'bytes=65536-' } });
    expect(beyond.status).toBe(416);
    expect((await fetch(client.url(streamUrl.replace('mock-', '')))).status).toBe(401);
  });

  it('makes a smaller copy, with progress, that saves once ready', async () => {
    const fileId = id('file', 1000);
    const { estimates, sizeBytes } = await client.copies.list({ params: { fileId } });
    expect(sizeBytes).toBeGreaterThan(0);
    expect(estimates.map(({ height }) => height)).toEqual([720, 1080]);
    const copy = await client.copies.start({
      params: { fileId },
      body: { height: 720, audioTrack: 1 },
    });
    expect(copy).toMatchObject({ status: 'queued', progress: 0 });
    await expect(
      problemOf(client.copies.start({ params: { fileId }, body: { height: 720, audioTrack: 9 } })),
    ).resolves.toMatchObject({ status: 422 });
    mock.tick();
    expect(await client.copies.get({ params: { fileId, copyId: copy.id } })).toMatchObject({
      status: 'converting',
      progress: 0.1,
    });
    for (let count = 0; count < 9; count += 1) mock.tick();
    const ready = await client.copies.get({ params: { fileId, copyId: copy.id } });
    expect(ready).toMatchObject({ status: 'ready', progress: 1 });
    const saved = await fetch(client.url(ready.downloadUrl ?? ''));
    expect(saved.status).toBe(200);
    expect(saved.headers.get('content-disposition')).toContain('(720p).mp4');
    await client.copies.cancel({ params: { fileId, copyId: copy.id } });
    expect((await client.copies.list({ params: { fileId } })).copies).toEqual([]);
    expect(await client.copies.updateSettings({ body: { keepDays: 3 } })).toEqual({
      keepDays: 3,
      maxCacheGb: 50,
    });
  });

  it('sends events that fit their schema, through a whole download', async () => {
    const events: ServerEvent[] = [];
    let connected = false;
    const stop = client.subscribe((event) => events.push(event), {
      onConnectedChange: (now) => {
        connected = now;
      },
    });
    await vi.waitFor(() => {
      expect(connected).toBe(true);
    });
    for (let count = 0; count < 40; count += 1) mock.tick();
    await client.attention.act({
      params: { attentionItemId: id('attention', 2) },
      body: { action: 'grab', releaseId: id('release', 2) },
    });
    await vi.waitFor(() => {
      expect(new Set(events.map(({ type }) => type))).toEqual(
        new Set([
          'queue_progress',
          'language_check',
          'attention_added',
          'import_done',
          'disk_space',
          'indexer_health',
          'grab',
          'attention_resolved',
        ]),
      );
    });
    stop();
    for (const event of events) ServerEventSchema.parse(event);
    const added = events.find((event) => event.type === 'attention_added');
    expect(added).toMatchObject({ item: { kind: 'failed_check' }, openCount: 12 });
  });

  it('keeps the Plex token without sending it back, and tests it', async () => {
    const saved = await client.plex.update({
      body: { url: 'http://127.0.0.1:32400', token: 'a-plex-token' },
    });
    expect(saved).toEqual({ url: 'http://127.0.0.1:32400', hasToken: true });
    const tested = await client.plex.test({ body: {} });
    expect(tested.ok).toBe(true);
    expect(tested.sections).toHaveLength(2);
  });

  it('sends feedback once Linear is set up', async () => {
    const report = { kind: 'bug' as const, title: 'The queue is stuck' };
    await expect(client.feedback.send({ body: report })).rejects.toMatchObject({
      problem: { status: 409 },
    });
    const { projects } = await client.feedback.test({ body: { apiKey: 'lin_api_mock' } });
    const [project] = projects;
    const saved = await client.feedback.updateConfig({ body: { apiKey: 'lin_api_mock', project } });
    expect(saved).toEqual({ hasApiKey: true, project });
    expect(await client.feedback.send({ body: report })).toMatchObject({ identifier: 'MOCK-1' });
  });

  it('adds an artist found by the lookup, and changes and removes them', async () => {
    const { items } = await client.music.lookupArtists({ query: { text: 'radio' } });
    const [radiohead] = items;
    expect(radiohead?.name).toBe('Radiohead');
    const added = await client.music.addArtist({
      body: { musicbrainzId: radiohead?.id ?? '' },
    });
    expect(added).toMatchObject({ name: 'Radiohead', monitored: true, albums: [] });
    const again = await client.music.lookupArtists({ query: { text: 'radio' } });
    expect(again.items[0]?.artistId).toBe(added.id);
    const changed = await client.music.updateArtist({
      params: { artistId: added.id },
      body: { monitored: false, albumTypes: ['album'] },
    });
    expect(changed).toMatchObject({ monitored: false, albumTypes: ['album'] });
    const names = async () => (await client.music.listArtists()).items.map(({ name }) => name);
    expect(await names()).toEqual(['Mira Okafor', 'The Paper Lanterns', 'Radiohead']);
    await client.music.removeArtist({ params: { artistId: added.id } });
    expect(await names()).toEqual(['Mira Okafor', 'The Paper Lanterns']);
  });

  it('finds songs with the albums they are on, and which are in the library', async () => {
    const { items } = await client.music.lookupTracks({ query: { text: 'paper boats' } });
    expect(items.map(({ title, artist }) => [title, artist])).toEqual([
      ['Paper Boats', 'The Paper Lanterns'],
    ]);
    expect(items[0]?.albums.map(({ title, titleId }) => [title.title, titleId])).toEqual([
      ['Harbour Lights', id('title', 11)],
      ['Paper Moons', undefined],
    ]);
  });

  it('has made-up artists with their albums, and each album its tracks', async () => {
    const { items } = await client.music.listArtists();
    const lanterns = items.find(({ name }) => name === 'The Paper Lanterns');
    expect(lanterns).toMatchObject({ albumCount: 2, downloadedCount: 1 });
    const artist = await client.music.getArtist({ params: { artistId: lanterns?.id ?? '' } });
    expect(artist.albums.map(({ title }) => title)).toEqual(['Harbour Lights', 'Static Bloom']);
    const titleId = artist.albums[1]?.id ?? '';
    const { album, tracks } = await client.music.getAlbum({ params: { titleId } });
    expect(album.artistCredit).toBe('The Paper Lanterns');
    expect(tracks).toHaveLength(6);

    await client.music.removeArtist({ params: { artistId: artist.id } });
    const left = await client.library.list({ query: { mediaType: ['music'] } });
    expect(left.items.map(({ title }) => title)).toEqual(['Sundial']);
  });

  it('keeps the platforms a game is wanted on, and searches one of them', async () => {
    const { items } = await client.library.list({ query: { mediaType: ['game'] } });
    const starfall = items.find(({ title }) => title === 'Starfall Drift');
    expect(starfall?.status).toBe('wanted');
    const titleId = starfall?.id ?? '';
    const changed = await client.games.setPlatforms({
      params: { titleId },
      body: { platforms: [{ platform: 'windows' }, { platform: 'switch', monitored: false }] },
    });
    expect(changed.platforms).toEqual([
      { platform: 'windows', monitored: true, status: 'downloaded' },
      { platform: 'switch', monitored: false, status: 'missing' },
    ]);
    expect((await client.library.get({ params: { titleId } })).status).toBe('downloaded');

    const search = await client.search.start({ body: { titleId, platform: 'switch' } });
    for (let tick = 0; tick < 10; tick += 1) mock.tick();
    const done = await client.search.get({ params: { searchId: search.id } });
    expect(new Set(done.releases.map(({ parsed }) => parsed.platform))).toEqual(
      new Set(['switch']),
    );

    const [comet] = (await client.metadata.search({ query: { query: 'comet', mediaType: 'game' } }))
      .results;
    const body = { mediaType: 'game' as const, externalIds: comet?.externalIds ?? { igdb: '0' } };
    expect((await problemOf(client.library.add({ body }))).status).toBe(400);
    const added = await client.library.add({ body: { ...body, platforms: ['ps5'] } });
    expect(added.platforms).toEqual([{ platform: 'ps5', monitored: true, status: 'wanted' }]);
  });

  it('lists library folders no title holds, and adds them', async () => {
    const listed = await client.libraryImport.unmapped({ query: { mediaType: 'film' } });
    expect(listed.mediaFolder).toBe('/srv/media/Movies');
    const [matched] = listed.folders;
    expect(matched?.match?.title).toBe('Night of the Living Dead');
    const { results } = await client.libraryImport.import({
      body: {
        mediaType: 'film',
        folders: [{ path: matched?.path ?? '', externalIds: { tmdb: '10331' } }],
      },
    });
    expect(results[0]).toMatchObject({ status: 'added', filesRecorded: 1 });
    const after = await client.libraryImport.unmapped({ query: { mediaType: 'film' } });
    expect(after.folders.map(({ name }) => name)).toEqual(['home videos']);
    expect(
      (await client.libraryImport.unmapped({ query: { mediaType: 'anime' } })).mediaFolder,
    ).toBeUndefined();
  });

  it('replays missed events, or asks for a resync when it cannot', async () => {
    const read = async (lastEventId?: string) => {
      const response = await fetch(`${baseUrl}/api/events`, {
        headers: lastEventId === undefined ? {} : { 'Last-Event-ID': lastEventId },
      });
      const reader = response.body?.pipeThrough(new TextDecoderStream()).getReader();
      let text = '';
      while (!text.endsWith('\n\n')) text += (await reader?.read())?.value ?? '';
      // Give a replay that comes in several chunks time to arrive.
      const rest = await Promise.race([
        reader?.read().then(({ value }) => value),
        new Promise<string>((resolve) => setTimeout(resolve, 50, '')),
      ]);
      await reader?.cancel();
      return text + (rest ?? '');
    };
    const first = await read();
    expect(first).toMatch(/^id: \w+-0\n\n$/);
    mock.tick();
    const replay = await read(first.slice(4).trim());
    expect(replay).toContain('"type":"queue_progress"');
    expect(await read('another-5')).toContain('"type":"resync"');
  });
});

describe('the *arr import mock', () => {
  it('previews per app, refuses a wrong key, and counts what an import adds', async () => {
    const connections = [
      { app: 'radarr' as const, baseUrl: 'http://radarr.test', apiKey: 'key' },
      { app: 'prowlarr' as const, baseUrl: 'http://prowlarr.test', apiKey: 'wrong' },
    ];
    const preview = await client.migrate.arrDryRun({ body: { connections } });
    expect(preview.sources.map(({ app, ok }) => [app, ok])).toEqual([
      ['radarr', true],
      ['prowlarr', false],
    ]);
    expect(preview.indexers).toEqual([]);
    const result = await client.migrate.arrImport({ body: { connections } });
    expect(result.added).toMatchObject({ titles: 2, mediaFolders: 1, files: 1 });
    expect(result.updated.qualityProfiles).toBe(1);
  });
});

describe('the mock chat', () => {
  it('answers in pieces, and keeps the conversation for the device', async () => {
    const events = await chat('what is in my library?');
    expect(events[0]?.type).toBe('start');
    expect(events.map(({ type }) => type)).toContain('tool_call');
    expect(events.at(-1)).toMatchObject({ type: 'done', reason: 'answered' });
    const { conversationId } = events[0] as { conversationId: string };
    const kept = z
      .object({ entries: z.array(z.object({ role: z.string() })) })
      .parse(await (await fetch(`${baseUrl}/api/chat/${conversationId}`)).json());
    expect(kept.entries.map(({ role }) => role)).toEqual([
      'user',
      'assistant',
      'tool',
      'assistant',
    ]);
    const other = await fetch(`${baseUrl}/api/chat/${conversationId}`, {
      headers: { Authorization: 'Bearer another-device' },
    });
    expect(other.status).toBe(404);
  });

  it('waits for a confirmation before a grab, and changes nothing on a no', async () => {
    for (const confirm of [true, false]) {
      let conversationId = '';
      const events = await chat('grab the first film', undefined, (event) => {
        if (event.type === 'start') conversationId = event.conversationId;
        if (event.type === 'confirm') {
          void fetch(`${baseUrl}/api/chat/${conversationId}/confirm`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ confirmId: event.confirmId, confirm }),
          });
        }
      });
      expect(events.find(({ type }) => type === 'confirm_closed')).toMatchObject({
        outcome: confirm ? 'accepted' : 'declined',
      });
      const result = events.filter((event) => event.type === 'tool_result').at(-1);
      expect(result && 'content' in result && result.content).toMatch(
        confirm ? /"grabbed":true/ : /nothing changed/,
      );
    }
  });

  it('says AI is unavailable when no model is set up', async () => {
    await client.ai.updateSettings({ body: { local: null } });
    expect(await client.chat.status()).toEqual({ available: false, reason: 'No AI is set up' });
    const events = await chat('hello');
    expect(events.map(({ type }) => type)).toEqual(['start', 'unavailable', 'done']);
  });
});

describe('Discover details and people', () => {
  it('opens a film, one of its cast, and one of their titles, all made up', async () => {
    const details = await client.metadata.details({
      params: { provider: 'tmdb', mediaType: 'film', id: '329865' },
    });
    expect(details.item.title).toBe('Arrival');
    expect(details.cast).toHaveLength(3);
    expect(details.recommendations.every((item) => item.mediaType === 'film')).toBe(true);
    const [member] = details.cast;
    if (!member) throw new Error('no cast');
    expect(member.photoUrl).toMatch(/^\/api\/images\/person-\d+$/);
    const photo = await fetch(`${baseUrl}${member.photoUrl ?? ''}`);
    expect(photo.headers.get('content-type')).toBe('image/svg+xml');

    const person = await client.metadata.person({
      params: { provider: 'tmdb', id: member.personId },
    });
    expect(person.name).toBe(member.name);
    expect(person.credits.map(({ item }) => item.title)).toContain('Arrival');
    expect(person.credits[0]?.knownFor).toBe(true);
  });

  it('gives an anime its characters and voices', async () => {
    const details = await client.metadata.details({
      params: { provider: 'anilist', mediaType: 'anime', id: '153518' },
    });
    expect(details.cast).toEqual([]);
    const voice = details.characters[0]?.voiceActors[0];
    expect(voice?.language).toBe('japanese');
    const person = await client.metadata.person({
      params: { provider: 'anilist', id: voice?.personId ?? '' },
    });
    expect(person.credits.every(({ item }) => item.mediaType === 'anime')).toBe(true);
  });

  it('answers 404 for a title it does not know', async () => {
    const problem = await problemOf(
      client.metadata.details({ params: { provider: 'tmdb', mediaType: 'film', id: '1' } }),
    );
    expect(problem.status).toBe(404);
  });

  it('acts as a server with no TMDB key when asked', async () => {
    mock.stop();
    use(createMockApi({ tickMs: 0, tmdb: false }));
    const { rows, unavailable } = await client.metadata.discover();
    expect(unavailable).toEqual([
      { mediaType: 'film', reason: 'tmdb_key_missing' },
      { mediaType: 'series', reason: 'tmdb_key_missing' },
    ]);
    expect(rows.flatMap((row) => row.items).every((item) => item.mediaType === 'anime')).toBe(true);
    const problem = await problemOf(
      client.metadata.details({ params: { provider: 'tmdb', mediaType: 'film', id: '329865' } }),
    );
    expect(problem.status).toBe(503);
  });
});
