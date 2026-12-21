import { ApiError } from '@arrhub/contracts/client';
import type { Client } from '@arrhub/contracts/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { askedMessage, connect, mcpWith, yes } from '../guards/testing.js';
import type { Answer } from '../guards/testing.js';
import { checkTool } from '../registry/load.js';
import { findTmdbData } from '../registry/tmdb-guard.js';
import tool from './report_wrong.js';

const titleId = '1c2f9e1a-4c4b-4e8e-9d55-0d1a2b3c4d01';
const done = '1c2f9e1a-4c4b-4e8e-9d55-0d1a2b3c4b01';
const running = '1c2f9e1a-4c4b-4e8e-9d55-0d1a2b3c4b02';
const held = '1c2f9e1a-4c4b-4e8e-9d55-0d1a2b3c4b03';
const releaseId = '1c2f9e1a-4c4b-4e8e-9d55-0d1a2b3c4e01';
const heldRelease = '1c2f9e1a-4c4b-4e8e-9d55-0d1a2b3c4e02';
const attentionId = '1c2f9e1a-4c4b-4e8e-9d55-0d1a2b3c4c01';
const stamp = '2026-12-21T10:00:00.000Z';

const download = (
  id: string,
  status: string,
  release = releaseId,
  name = 'Show.2010.1080p-GRP',
) => ({
  id,
  grabId: '1c2f9e1a-4c4b-4e8e-9d55-0d1a2b3c4f01',
  titleId,
  releaseId: release,
  infoHash: 'c'.repeat(40),
  torrentName: name,
  status,
  progress: status === 'downloading' ? 0.5 : 1,
  sizeBytes: 100,
  downloadedBytes: 100,
  downloadPath: '/downloads/Inceptionary Dreams',
  // TMDB's name, which must never be sent.
  titleName: 'Inceptionary Dreams',
  downloadBytesPerSecond: 0,
  createdAt: stamp,
  updatedAt: stamp,
});

const fakeApi = (removeFails = false) => {
  const remove = vi.fn(() =>
    removeFails
      ? Promise.reject(new ApiError({ type: 'about:blank', title: 'Bad Gateway', status: 502 }))
      : Promise.resolve(undefined),
  );
  const act = vi.fn(() => Promise.resolve({}));
  const api = {
    queue: {
      list: vi.fn(() =>
        Promise.resolve({
          items: [
            download(done, 'imported'),
            download(running, 'downloading'),
            download(held, 'paused', heldRelease, 'Show.2010.German.1080p-DE'),
          ],
          total: 3,
        }),
      ),
      remove,
    },
    attention: {
      list: vi.fn(() =>
        Promise.resolve({
          items: [
            {
              id: attentionId,
              titleId,
              releaseId: heldRelease,
              kind: 'failed_check',
              message: 'The file is in German, not English',
              offers: [],
              resolved: false,
              releases: [],
              titleName: 'Inceptionary Dreams',
              createdAt: stamp,
              updatedAt: stamp,
            },
          ],
          total: 1,
        }),
      ),
      act,
    },
  } as unknown as Client;
  return { api, remove, act };
};

const replies: unknown[] = [];
afterEach(() => {
  for (const reply of replies.splice(0)) {
    expect(findTmdbData(reply)).toBeUndefined();
    const text = JSON.stringify(reply);
    for (const leak of ['Inceptionary', '/downloads', 'c'.repeat(40)]) {
      expect(text).not.toContain(leak);
    }
  }
});

type Reply = {
  isError?: boolean;
  content?: { text: string }[];
  structuredContent?: Record<string, unknown>;
};

const run = async (api: Client, downloadId: string, answer?: Answer): Promise<Reply> => {
  if (!tool.input) throw new Error('no input');
  const reply = await tool.run(tool.input.parse({ downloadId }), { api, mcp: mcpWith(answer) });
  replies.push(reply);
  return reply as Reply;
};

const text = (reply: Reply) => reply.content?.map((item) => item.text).join('') ?? '';

describe('report_wrong', () => {
  it('passes the loader checks', () => {
    expect(() => {
      checkTool(tool, 'report_wrong.ts');
    }).not.toThrow();
  });

  it('asks first, naming the release, and changes nothing yet', async () => {
    const { api, remove, act } = fakeApi();
    const reply = await run(api, done);
    expect(askedMessage(reply)).toBe(
      'Report Show.2010.1080p-GRP as the wrong language? ArrHub will remove the download and its ' +
        'data from the download client, blocklist the release and search again. Files already ' +
        'imported stay.',
    );
    expect(remove).not.toHaveBeenCalled();
    expect(act).not.toHaveBeenCalled();
  });

  it('removes, blocklists and searches again on yes', async () => {
    const { api, remove, act } = fakeApi();
    const reply = await run(api, done, yes);
    expect(remove).toHaveBeenCalledWith(
      expect.objectContaining({
        params: { downloadItemId: done },
        query: { blocklist: true, searchAgain: true },
      }),
    );
    expect(act).not.toHaveBeenCalled();
    expect(reply.structuredContent).toEqual({
      reported: true,
      downloadId: done,
      releaseId,
      titleId,
      name: 'Show.2010.1080p-GRP',
      blocklisted: true,
      searchingAgain: true,
      via: 'queue',
    });
  });

  it("takes the post-download check's search again when it already flagged the download", async () => {
    const { api, remove, act } = fakeApi();
    const reply = await run(api, held, yes);
    expect(act).toHaveBeenCalledWith(
      expect.objectContaining({
        params: { attentionItemId: attentionId },
        body: { action: 'search_again' },
      }),
    );
    expect(remove).not.toHaveBeenCalled();
    expect(reply.structuredContent).toMatchObject({ via: 'failed_check' });
  });

  it.each<Answer>([
    { action: 'decline' },
    { action: 'cancel' },
    { action: 'accept', content: { confirm: false } },
  ])('changes nothing when the answer is %j', async (answer) => {
    const { api, remove, act } = fakeApi();
    expect(text(await run(api, done, answer))).toMatch(/did not confirm/);
    expect(remove).not.toHaveBeenCalled();
    expect(act).not.toHaveBeenCalled();
  });

  it('refuses an unknown or unfinished download without asking', async () => {
    const { api, remove } = fakeApi();
    const unknown = await run(api, '1c2f9e1a-4c4b-4e8e-9d55-0d1a2b3c4bff', yes);
    expect(text(unknown)).toMatch(/No download has that id/);
    const unfinished = await run(api, running, yes);
    expect(text(unfinished)).toBe(
      'Nothing changed: the download has not finished (downloading). Report it once it has.',
    );
    expect(askedMessage(unfinished)).toBeUndefined();
    expect(remove).not.toHaveBeenCalled();
  });

  it('answers a download client that did not answer, without throwing', async () => {
    const { api } = fakeApi(true);
    const reply = await run(api, done, yes);
    expect(reply.isError).toBe(true);
    expect(text(reply)).toMatch(/download client did not answer/);
  });
});

describe('report_wrong over MCP', () => {
  let close: (() => Promise<unknown>) | undefined;
  afterEach(async () => {
    await close?.();
    close = undefined;
  });

  it('asks the person, and acts on yes only', async () => {
    const { api, remove } = fakeApi();
    const session = await connect([tool], api, 'modern', () => ({ action: 'decline' }));
    close = session.close;
    const declined = await session.client.callTool({
      name: 'report_wrong',
      arguments: { downloadId: done },
    });
    replies.push(declined);
    expect(remove).not.toHaveBeenCalled();
    await session.close();

    const agreed = await connect([tool], api, 'modern', () => yes);
    close = agreed.close;
    const result = await agreed.client.callTool({
      name: 'report_wrong',
      arguments: { downloadId: done },
    });
    replies.push(result);
    expect(result.structuredContent).toMatchObject({ reported: true });
    expect(remove).toHaveBeenCalledTimes(1);
  });
});
