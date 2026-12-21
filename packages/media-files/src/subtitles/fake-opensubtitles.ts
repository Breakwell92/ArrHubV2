// For tests: a stand-in for OpenSubtitles on loopback, answering with the shapes their REST API
// documents. Written by hand, not recorded from their service.
import { createServer } from 'node:http';
import type { IncomingHttpHeaders, ServerResponse } from 'node:http';

/** The ports tests may use for fake services. */
export const fakePorts = [4540, 4541, 4542, 4543, 4544, 4545, 4546, 4547, 4548, 4549];

export interface SeenRequest {
  method: string;
  url: string;
  headers: IncomingHttpHeaders;
  body: string;
  at: number;
}

export type Answer = (request: SeenRequest, response: ServerResponse, url: string) => void;

export interface FakeOpenSubtitles {
  /** The API's address, such as `http://127.0.0.1:4540/api/v1`. */
  apiUrl: string;
  /** The server's own address, for download links. */
  origin: string;
  requests: SeenRequest[];
  close: () => Promise<void>;
}

export const sendJson = (response: ServerResponse, body: unknown, status = 200, headers = {}) => {
  response.writeHead(status, { 'content-type': 'application/json', ...headers });
  response.end(JSON.stringify(body));
};

/** A search result as their API sends one. */
export const searchResult = (
  id: number,
  attributes: Record<string, unknown> = {},
): Record<string, unknown> => ({
  id: String(id),
  type: 'subtitle',
  attributes: {
    subtitle_id: String(id),
    language: 'en',
    download_count: 1200,
    new_download_count: 10,
    hearing_impaired: false,
    hd: true,
    fps: 23.976,
    votes: 0,
    ratings: 0,
    from_trusted: false,
    foreign_parts_only: false,
    upload_date: '2024-01-02T03:04:05Z',
    ai_translated: false,
    machine_translated: false,
    release: 'Movie.2020.1080p.BluRay.x264-GROUP',
    uploader: { uploader_id: 1, name: 'someone', rank: 'trusted' },
    feature_details: { feature_type: 'Movie', year: 2020, title: 'Movie', imdb_id: 1234567 },
    url: `https://www.opensubtitles.com/en/subtitles/${String(id)}`,
    files: [
      { file_id: id * 10, cd_number: 1, file_name: 'Movie.2020.1080p.BluRay.x264-GROUP.srt' },
    ],
    moviehash_match: false,
    ...attributes,
  },
});

export const searchPage = (data: unknown[]) => ({
  total_pages: 1,
  total_count: data.length,
  per_page: 60,
  page: 1,
  data,
});

export const loginAnswer = {
  user: {
    allowed_translations: 1,
    allowed_downloads: 20,
    level: 'Sub leecher',
    user_id: 66,
    ext_installed: false,
    vip: false,
  },
  base_url: 'api.opensubtitles.com',
  token: 'fake-token-123456',
  status: 200,
};

export const downloadAnswer = (origin: string, fileId: number) => ({
  link: `${origin}/download/${String(fileId)}/subfile/Movie.srt`,
  file_name: 'Movie.2020.1080p.BluRay.x264-GROUP.srt',
  requests: 3,
  remaining: 17,
  message: 'Your quota will be renewed in 07 hours and 30 minutes (2026-12-22 05:00:00 UTC) ',
  reset_time: '07 hours and 30 minutes',
  reset_time_utc: '2026-12-22T05:00:00.000Z',
});

export const quotaAnswer = {
  requests: 21,
  remaining: -1,
  message:
    'You have downloaded your allowed 20 subtitles for 24h.Your quota will be renewed in 07 hours and 30 minutes (2026-12-22 05:00:00 UTC) ',
  reset_time: '07 hours and 30 minutes',
  reset_time_utc: '2026-12-22T05:00:00.000Z',
};

export const subtitleText = '1\n00:00:01,000 --> 00:00:03,000\nHello there.\n';

/** The default answers, for a custom `answer` to fall back on. */
export const defaultAnswer: Answer = (request, response, origin) => {
  const path = request.url.split('?')[0] ?? '';
  if (path === '/api/v1/login') {
    sendJson(response, loginAnswer);
  } else if (path === '/api/v1/subtitles') {
    sendJson(response, searchPage([searchResult(1)]));
  } else if (path === '/api/v1/download') {
    const { file_id: fileId } = JSON.parse(request.body) as { file_id: number };
    sendJson(response, downloadAnswer(origin, fileId));
  } else if (path.startsWith('/download/')) {
    response.writeHead(200, { 'content-type': 'application/x-subrip' });
    response.end(subtitleText);
  } else {
    sendJson(response, { message: 'Not found' }, 404);
  }
};

const listen = (server: ReturnType<typeof createServer>, port: number) =>
  new Promise<boolean>((resolve) => {
    const onError = () => {
      resolve(false);
    };
    server.once('error', onError);
    server.listen(port, '127.0.0.1', () => {
      server.off('error', onError);
      resolve(true);
    });
  });

/**
 * Starts the fake on the first free port of 4540 to 4549. `answer` handles every request; the
 * default answers like OpenSubtitles with one English subtitle.
 */
export const startFakeOpenSubtitles = async (answer?: Answer): Promise<FakeOpenSubtitles> => {
  const requests: SeenRequest[] = [];
  let origin = '';
  const server = createServer((request, response) => {
    const chunks: Buffer[] = [];
    request.on('data', (chunk: Buffer) => chunks.push(chunk));
    request.on('end', () => {
      const seen = {
        method: request.method ?? '',
        url: request.url ?? '/',
        headers: request.headers,
        body: Buffer.concat(chunks).toString('utf8'),
        at: Date.now(),
      };
      requests.push(seen);
      // Tests start a new fake on the same port, so no connection may be kept for the next one.
      response.setHeader('connection', 'close');
      (answer ?? defaultAnswer)(seen, response, origin);
    });
  });
  for (const port of fakePorts) {
    if (await listen(server, port)) {
      origin = `http://127.0.0.1:${String(port)}`;
      return {
        apiUrl: `${origin}/api/v1`,
        origin,
        requests,
        close: () =>
          new Promise((resolve) => {
            server.closeAllConnections();
            server.close(() => {
              resolve();
            });
          }),
      };
    }
  }
  throw new Error('Ports 4540 to 4549 are all in use');
};
