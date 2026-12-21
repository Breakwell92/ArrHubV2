import type { PlexConfig, PlexTestResult, RouteInput, Routes } from '@arrhub/contracts';

type Input<Name extends keyof Routes['plex']> = RouteInput<Routes['plex'][Name]>;

const sections: PlexTestResult['sections'] = [
  { id: '1', title: 'Movies', type: 'movie', folders: ['/srv/media/Movies'] },
  { id: '2', title: 'TV Shows', type: 'show', folders: ['/srv/media/TV Shows'] },
];

/** A Plex connection kept in memory. The test answers with two libraries once a token is given. */
export const createMockPlex = () => {
  let config: PlexConfig = { hasToken: false };
  const apply = ({ url, token }: Input<'update'>['body']): PlexConfig => {
    const nextUrl = url === null ? undefined : (url ?? config.url);
    const hasToken = token === null ? false : token !== undefined || config.hasToken;
    return { ...(nextUrl !== undefined && { url: nextUrl }), hasToken };
  };
  return {
    get: (): PlexConfig => config,
    update: ({ body }: Input<'update'>): PlexConfig => {
      config = apply(body);
      return config;
    },
    test: ({ body }: Input<'test'>): PlexTestResult => {
      const trying = apply(body);
      if (trying.url === undefined)
        return { ok: false, message: 'Give the address of Plex.', sections: [] };
      if (!trying.hasToken) {
        return {
          ok: false,
          message: 'Plex refused the token. Give a token from Plex.',
          sections: [],
        };
      }
      return { ok: true, message: `Plex has ${String(sections.length)} libraries.`, sections };
    },
  };
};
