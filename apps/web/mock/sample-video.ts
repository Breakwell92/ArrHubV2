import { http, HttpResponse } from 'msw';
import sampleUrl from './sample.webm?url';

/**
 * Every file streams as the same 3-second test card, so the player can be built in mock mode.
 * sample.webm (7 KB, VP8, no sound) was recorded from a canvas with MediaRecorder in Edge. The
 * contract's mock sends placeholder bytes, which no browser can play, so this answers first.
 */
export const sampleVideoHandler = async () => {
  const bytes = new Uint8Array(await (await fetch(sampleUrl)).arrayBuffer());
  return http.get('/api/files/:fileId/stream', ({ request }) => {
    const size = bytes.length;
    const headers = { 'Content-Type': 'video/webm', 'Accept-Ranges': 'bytes' };
    const range = /^bytes=(\d+)-(\d*)$/.exec(request.headers.get('range') ?? '');
    if (!range) return new HttpResponse(bytes, { headers });
    const start = Number(range[1]);
    const end = Math.min(range[2] ? Number(range[2]) : size - 1, size - 1);
    if (start > end) return new HttpResponse(null, { status: 416 });
    return new HttpResponse(bytes.slice(start, end + 1), {
      status: 206,
      headers: {
        ...headers,
        'Content-Range': `bytes ${String(start)}-${String(end)}/${String(size)}`,
      },
    });
  });
};
