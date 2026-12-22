import type { DiscoverProvider, MetadataResult } from '@arrhub/contracts';

type Identity = Pick<MetadataResult, 'mediaType' | 'externalIds'>;
export interface DetailParams {
  provider: DiscoverProvider;
  mediaType: 'film' | 'series' | 'anime';
  id: string;
}

/** How the server names a title it can look up. */
export const detailParams = ({ mediaType, externalIds }: Identity): DetailParams | undefined => {
  if (mediaType === 'anime') {
    return externalIds.anilist
      ? { provider: 'anilist', mediaType, id: externalIds.anilist }
      : undefined;
  }
  if (mediaType === 'film' || mediaType === 'series') {
    return externalIds.tmdb ? { provider: 'tmdb', mediaType, id: externalIds.tmdb } : undefined;
  }
  return undefined;
};

/**
 * Where a title's detail view is: films and series by their TMDB id, anime by their AniList id,
 * as the server describes them. Undefined for a title without that id.
 */
export const detailPath = (title: Identity): string | undefined => {
  const params = detailParams(title);
  return params && `/discover/title/${params.provider}/${params.mediaType}/${params.id}`;
};

/** Where a person's page is, by the provider's own id for them. */
export const personPath = (provider: DiscoverProvider, personId: string) =>
  `/discover/person/${provider}/${personId}`;
