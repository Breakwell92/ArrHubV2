import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { errorStatuses, type Route, routes } from './index.js';

const all = Object.entries(routes).flatMap(([group, entries]) =>
  Object.entries<Route>(entries).map(([name, route]) => ({ name: `${group}.${name}`, route })),
);

describe('routes', () => {
  it('has one route per method and path', () => {
    const keys = all.map(({ route }) => `${route.method} ${route.path.replace(/:\w+/g, ':')}`);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it.each(all)('$name declares the parameters in its path', ({ route }) => {
    const inPath = [...route.path.matchAll(/:(\w+)/g)].map(([, name]) => name);
    expect(Object.keys(route.params?.shape ?? {}).sort()).toEqual(inPath.sort());
  });

  it('leaves only these routes open to anyone', () => {
    const open = all.filter(({ route }) => route.auth !== 'device');
    expect(open.map(({ name, route }) => `${name} ${route.auth}`)).toEqual([
      'session.signIn none',
      'session.signOut none',
      'session.readInvite none',
      'session.acceptInvite none',
      'metadata.image none',
      'files.stream signed',
      'files.download signed',
      'files.downloadAlbum signed',
      'files.downloadGame signed',
      'copies.download signed',
      'system.health none',
    ]);
  });

  it('lets members and strangers reach only these routes', () => {
    const listed = (access: Route['access']) =>
      all.filter(({ route }) => route.access === access).map(({ name }) => name);
    expect({
      anyone: listed('anyone'),
      member: listed('member'),
    }).toMatchInlineSnapshot(`
      {
        "anyone": [
          "session.signIn",
          "session.signOut",
          "session.readInvite",
          "session.acceptInvite",
          "system.health",
        ],
        "member": [
          "session.get",
          "library.list",
          "library.get",
          "library.add",
          "library.update",
          "library.remove",
          "library.setSeasonMonitored",
          "library.setEpisodeMonitored",
          "games.setPlatforms",
          "calendar.list",
          "metadata.search",
          "metadata.discover",
          "metadata.details",
          "metadata.person",
          "metadata.image",
          "requests.list",
          "requests.create",
          "requests.remove",
          "search.start",
          "search.get",
          "search.automatic",
          "search.grab",
          "queue.list",
          "queue.remove",
          "queue.retryImport",
          "quality.listProfiles",
          "language.getSettings",
          "language.setTitlePreference",
          "language.recheckTitle",
          "files.info",
          "files.createLinks",
          "files.createSeasonLinks",
          "files.stream",
          "files.download",
          "files.createAlbumDownload",
          "files.downloadAlbum",
          "files.createGameDownload",
          "files.downloadGame",
          "copies.list",
          "copies.start",
          "copies.get",
          "copies.cancel",
          "copies.download",
          "subtitles.getTitle",
          "subtitles.getFile",
          "subtitles.find",
          "subtitles.read",
          "events.stream",
          "feedback.send",
          "push.getConfig",
          "push.save",
          "push.remove",
          "push.test",
          "music.listArtists",
          "music.lookupArtists",
          "music.lookupTracks",
          "music.addArtist",
          "music.getArtist",
          "music.updateArtist",
          "music.removeArtist",
          "music.refreshArtist",
          "music.getAlbum",
        ],
      }
    `);
  });

  it('gives every list the same paging, sorting and answer', () => {
    const lists = all.filter(({ route }) => route.query && 'page' in route.query.shape);
    expect(lists.map(({ name }) => name)).toEqual([
      'devices.list',
      'library.list',
      'calendar.list',
      'queue.list',
      'history.list',
      'blocklist.list',
      'attention.list',
      'indexers.list',
      'indexers.definitions',
      'quality.listQualities',
      'quality.listProfiles',
      'language.reputation',
    ]);
    for (const { route } of lists) {
      const answer = route.responses[200];
      expect(answer).toBeInstanceOf(z.ZodObject);
      expect(Object.keys((answer as z.ZodObject).shape)).toEqual(['items', 'total']);
      expect(Object.keys(route.query?.shape ?? {}).slice(0, 3)).toEqual([
        'page',
        'pageSize',
        'sort',
      ]);
    }
  });
});

describe('errorStatuses', () => {
  it('adds the failures that follow from the route itself', () => {
    expect(errorStatuses(routes.library.add)).toEqual([400, 401, 404, 409, 500]);
    expect(errorStatuses(routes.system.status)).toEqual([401, 403, 500]);
    expect(errorStatuses(routes.system.health)).toEqual([500]);
  });
});
