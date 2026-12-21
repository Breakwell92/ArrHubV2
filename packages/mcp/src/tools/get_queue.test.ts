import type { Client } from '@arrhub/contracts/client';
import type { ServerContext } from '@modelcontextprotocol/server';
import { describe, expect, it, vi } from 'vitest';
import { findTmdbData } from '../registry/tmdb-guard.js';
import { checkTool } from '../registry/load.js';
import tool from './get_queue.js';

const mcp = { mcpReq: { signal: new AbortController().signal } } as unknown as ServerContext;

const parse = (value: object) => {
  if (!tool.input) throw new Error('The tool takes no input');
  return tool.input.parse(value);
};

const stamp = '2026-12-21T10:00:00.000Z';
const ids = {
  download: '3e4f5a6b-2c3d-4e5f-9a6b-7c8d9e0f1a01',
  finished: '3e4f5a6b-2c3d-4e5f-9a6b-7c8d9e0f1a02',
  grab: '3e4f5a6b-2c3d-4e5f-9a6b-7c8d9e0f1a03',
  title: '3e4f5a6b-2c3d-4e5f-9a6b-7c8d9e0f1a04',
  release: '3e4f5a6b-2c3d-4e5f-9a6b-7c8d9e0f1a05',
  result: '3e4f5a6b-2c3d-4e5f-9a6b-7c8d9e0f1a06',
};
// The queue API names the title with its TMDB name.
const titleName = 'Inceptionary Dreams';

const item = {
  id: ids.download,
  grabId: ids.grab,
  titleId: ids.title,
  releaseId: ids.release,
  infoHash: 'b'.repeat(40),
  torrentName: 'Inceptionary.Dreams.2010.1080p.BluRay-GRP',
  titleName,
  sizeBytes: 8 * 1024 ** 3,
  downloadedBytes: 2 * 1024 ** 3,
  progress: 0.25,
  seeders: 12,
  status: 'downloading',
  downloadPath: '/downloads/arrhub/Inceptionary.Dreams.2010.1080p.BluRay-GRP',
  downloadBytesPerSecond: 5 * 1024 ** 2,
  etaSeconds: 1229,
  createdAt: stamp,
  updatedAt: stamp,
};
const finished = {
  ...item,
  id: ids.finished,
  torrentName: 'Some.Show.S01E01.1080p.WEB-DL-XYZ',
  progress: 1,
  downloadedBytes: item.sizeBytes,
  status: 'error',
  downloadBytesPerSecond: 0,
  etaSeconds: undefined,
  error:
    'Import failed: Inceptionary Dreams (2010).mkv could not be moved to /media/films/Inceptionary Dreams (2010)',
  importResult: {
    id: ids.result,
    downloadItemId: ids.finished,
    titleId: ids.title,
    status: 'rejected',
    files: [
      {
        sourcePath: '/downloads/arrhub/x/Inceptionary Dreams (2010).mkv',
        destinationPath: '/media/films/Inceptionary Dreams (2010)/Inceptionary Dreams (2010).mkv',
        sizeBytes: 100,
      },
    ],
    verdict: {
      audioLanguages: ['fr'],
      subtitleLanguages: [],
      confidence: 0.95,
      decidingStage: 'downloaded_file_check',
      reasons: ['ffprobe found only French audio'],
      signals: [],
      checkedAt: stamp,
    },
    error: 'Wrong language for Inceptionary Dreams: fr, not English',
    createdAt: stamp,
  },
};

const fakeApi = () => {
  const list = vi.fn(() => Promise.resolve({ items: [item, finished], total: 2 }));
  return { api: { queue: { list } } as unknown as Client, list };
};

const run = async (api: Client, input: object = {}) => {
  const reply = await tool.run(parse(input), { api, mcp });
  return reply as { structuredContent: { total: number; items: Record<string, unknown>[] } };
};

describe('get_queue', () => {
  it('passes the loader checks', () => {
    expect(() => {
      checkTool(tool, 'get_queue.ts');
    }).not.toThrow();
  });

  it('lists downloads by release name, with progress and the post-download check', async () => {
    const { api } = fakeApi();
    const { structuredContent } = await run(api);
    expect(structuredContent.items).toEqual([
      {
        id: ids.download,
        titleId: ids.title,
        releaseId: ids.release,
        name: 'Inceptionary.Dreams.2010.1080p.BluRay-GRP',
        status: 'downloading',
        pct: 25,
        gb: 8,
        mbps: 5,
        etaSeconds: 1229,
        seeds: 12,
      },
      {
        id: ids.finished,
        titleId: ids.title,
        releaseId: ids.release,
        name: 'Some.Show.S01E01.1080p.WEB-DL-XYZ',
        status: 'error',
        pct: 100,
        gb: 8,
        seeds: 12,
        error: 'Import failed: [title] (2010).mkv could not be moved to [path]',
        check: {
          status: 'rejected',
          files: 1,
          lang: {
            audio: ['fr'],
            subs: [],
            conf: 0.95,
            stage: 'downloaded_file_check',
            why: ['ffprobe found only French audio'],
          },
          error: 'Wrong language for [title]: fr, not English',
        },
      },
    ]);
  });

  it("never sends the title's TMDB name, paths or the info hash", async () => {
    const { api } = fakeApi();
    const reply = await run(api);
    const text = JSON.stringify(reply);
    expect(findTmdbData(reply)).toBeUndefined();
    // The release name holds the words of the title, as the release gives them. That is allowed.
    expect(text).not.toContain(titleName);
    expect(text).not.toContain('/downloads/');
    expect(text).not.toContain('/media/');
    expect(text).not.toContain('b'.repeat(40));
  });

  it('asks for unfinished downloads by default, and for every status when asked', async () => {
    const { api, list } = fakeApi();
    await run(api, { limit: 5 });
    expect(list).toHaveBeenLastCalledWith(
      expect.objectContaining({ query: { pageSize: 5, sort: '-createdAt' } }),
    );
    await run(api, { includeImported: true });
    const query = () =>
      (list.mock.lastCall as unknown as [{ query: { status?: string[] } }])[0].query;
    expect(query().status).toEqual(expect.arrayContaining(['imported', 'downloading']));
    await run(api, { status: ['stalled'] });
    expect(query().status).toEqual(['stalled']);
  });
});
