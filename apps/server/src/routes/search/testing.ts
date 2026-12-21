// A server with search, grab, the film library and a fake qBittorrent, for the tests of both.
import type { NetworkInterfaceInfo } from 'node:os';
import { IndexerIdSchema, PluginError } from '@arrhub/contracts';
import type { IndexerResult, Search, ServerEvent, Title } from '@arrhub/contracts';
import { FakeDownloadClient, FakeIndexerProvider } from '@arrhub/contracts/fakes';
import { judgeBinding } from '@arrhub/download-qbittorrent';
import type { LocalInterfaces, QbittorrentBinding } from '@arrhub/download-qbittorrent';
import type { FeatureContext } from '../../app/feature.js';
import { asAdmin, createTestApp } from '../../testing/app.js';
import { createDownloadClientFeature } from '../download-client/index.js';
import { createGrabFeature } from '../grab/index.js';
import library from '../library/index.js';
import { createSearchFeature } from './index.js';

const gb = 1024 ** 3;
export const indexerId = IndexerIdSchema.parse('00000000-0000-4000-8000-00000000000a');
export const brokenId = IndexerIdSchema.parse('00000000-0000-4000-8000-00000000000b');

export const result = (releaseName: string, sizeGb: number, seeders = 40): IndexerResult => ({
  releaseName,
  indexerId,
  downloadUrl: `magnet:?xt=urn:btih:${Buffer.from(releaseName).toString('hex').slice(0, 40)}`,
  sizeBytes: Math.round(sizeGb * gb),
  seeders,
  categories: [2000],
  attributes: {},
});

const capabilities = {
  categories: [{ id: 2000, name: 'Movies', mediaTypes: ['film' as const], platforms: [] }],
  filmIds: [],
  episodeIds: [],
};

const info = (address: string): NetworkInterfaceInfo => ({
  address,
  netmask: '255.255.255.0',
  family: 'IPv4',
  mac: '00:00:00:00:00:00',
  internal: false,
  cidr: `${address}/24`,
});

/** Nothing here reaches the network: the indexers and qBittorrent are fakes. Close `app` after. */
export const startSearchServer = async () => {
  const client = new FakeDownloadClient();
  const world: { binding: QbittorrentBinding; here: LocalInterfaces } = {
    binding: { interfaceId: 'wg0', address: '', up: [{ id: 'wg0', name: 'wg0' }] },
    here: { wg0: [info('10.2.0.2')] },
  };
  const events: ServerEvent[] = [];
  let context: FeatureContext | undefined;
  const server = await createTestApp({
    features: {
      'download-client': createDownloadClientFeature(() => ({
        client,
        vpn: {
          check: (required) => Promise.resolve(judgeBinding(required, world.binding, world.here)),
        },
      })),
      grab: createGrabFeature(),
      library,
      search: (feature) => {
        context = feature;
        feature.events.subscribe(({ event }) => events.push(event));
        return createSearchFeature()(feature);
      },
    },
  });
  if (!context) throw new Error('the search feature did not load');
  const { registry } = context;
  const indexer = new FakeIndexerProvider({
    indexerId,
    capabilities,
    results: [
      result('Heat.1995.1080p.BluRay.x264-GRP', 12),
      result('Heat.1995.1080p.WEB-DL.DDP5.1.H.264-GRP', 7, 300),
      result('Heat.1995.720p.WEB-DL.DDP5.1.H.264-GRP', 3),
      result('Cold.Heat.2011.1080p.BluRay.x264-GRP', 9),
    ],
  });
  const broken = new FakeIndexerProvider({ indexerId: brokenId, capabilities });
  broken.fail('search', new PluginError('unreachable', 'no answer within 60s'));
  registry.indexers.register(indexer);
  registry.indexers.register(broken);

  /** `body` is the JSON answer, typed as the caller expects. */
  const send = async (method: string, url: string, payload?: object) => {
    const response = await server.app.inject({
      method: method as 'GET',
      url,
      headers: asAdmin,
      ...(payload && { payload }),
    });
    const body: unknown = response.body === '' ? undefined : response.json();
    return { status: response.statusCode, body };
  };
  const saved = await send('PATCH', '/api/download-client', { baseUrl: 'http://127.0.0.1:8080' });
  if (saved.status !== 200) throw new Error('the download client was not saved');

  const film: Title = server.database.titles.create({
    mediaType: 'film',
    title: 'Heat',
    year: 1995,
    runtimeMinutes: 170,
    alternativeTitles: [],
    externalIds: { tmdb: '949' },
    monitored: true,
    waitForMatch: false,
  });

  /** Waits for an interactive search to finish. */
  const finished = async (id: string): Promise<Search> => {
    for (let tries = 0; tries < 100; tries += 1) {
      const body = (await send('GET', `/api/searches/${id}`)).body as Search;
      if (body.status === 'done') return body;
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    throw new Error('the search did not finish');
  };

  /** What was sent to qBittorrent. */
  const adds = () =>
    client.calls.filter(({ method }) => method === 'add').map(({ args }) => args[0]);

  const { jobs } = context;
  return { ...server, client, indexer, world, events, registry, jobs, send, film, finished, adds };
};
