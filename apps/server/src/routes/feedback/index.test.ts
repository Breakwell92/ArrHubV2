import { afterEach, expect, it, vi } from 'vitest';
import { asAdmin, createTestApp } from '../../testing/app.js';
import { createFeedbackFeature } from './index.js';

const closers: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  for (const close of closers.splice(0)) await close();
});

const apiKey = 'lin_api_very_secret';
const project = { id: 'project-1', name: 'ArrHub V2' };
const bugLabel = { id: 'bug', name: 'Bug', team: null };
const reportLabel = { id: 'report', name: 'In-app report', team: { id: 'team-1' } };

interface Sent {
  query: string;
  variables: { input?: Record<string, unknown> };
}

/** A Linear that records every request. `answer` can take over any of them. */
const fakeLinear = (
  labels: object[] = [bugLabel, reportLabel],
  answer?: (sent: Sent) => Response | undefined,
) => {
  const requests: (Sent & { init: RequestInit })[] = [];
  const fetcher = vi.fn((_input: string | URL | Request, init: RequestInit = {}) => {
    const sent = JSON.parse(init.body as string) as Sent;
    requests.push({ ...sent, init });
    const special = answer?.(sent);
    if (special) return Promise.resolve(special);
    if (new Headers(init.headers).get('Authorization') !== apiKey) {
      return Promise.resolve(new Response('{}', { status: 401 }));
    }
    const { query } = sent;
    const data = query.includes('issueCreate')
      ? {
          issueCreate: {
            success: true,
            issue: { identifier: 'DEV-500', url: 'https://linear.app/x/issue/DEV-500' },
          },
        }
      : query.includes('issueLabelCreate')
        ? { issueLabelCreate: { issueLabel: { id: 'new-label' } } }
        : query.includes('issueLabels')
          ? { project: { teams: { nodes: [{ id: 'team-1' }] } }, issueLabels: { nodes: labels } }
          : { projects: { nodes: [{ id: 'project-2', name: 'Zed' }, project] } };
    return Promise.resolve(Response.json({ data }));
  });
  const input = (mutation: string) =>
    requests.find(({ query }) => query.includes(mutation))?.variables.input;
  return { fetcher, requests, input };
};

const start = async (linear = fakeLinear()) => {
  const test = await createTestApp({
    features: { feedback: createFeedbackFeature({ fetch: linear.fetcher, version: '1.2.3' }) },
    config: { defaultIndexers: false },
  });
  closers.push(() => test.app.close());
  await test.app.ready();
  const send = async (method: 'GET' | 'PATCH' | 'POST', url: string, payload?: object) => {
    const response = await test.app.inject({
      method,
      url: `/api/feedback${url}`,
      headers: asAdmin,
      ...(payload && { payload }),
    });
    return { status: response.statusCode, body: response.json<Record<string, unknown>>() };
  };
  return { ...test, send, linear };
};

const report = {
  kind: 'bug',
  title: 'The queue is stuck',
  details: 'It stays at 99%.',
  page: '/queue',
  browser: 'Firefox `on` Android',
};

it('keeps the key without ever sending it back', async () => {
  const { send } = await start();
  expect((await send('GET', '/config')).body).toEqual({ hasApiKey: false });
  const saved = await send('PATCH', '/config', { apiKey, project });
  expect(saved.body).toEqual({ hasApiKey: true, project });
  expect((await send('PATCH', '/config', { apiKey: null })).body).toEqual({
    hasApiKey: false,
    project,
  });
});

it('lists the projects by name with an unsaved key', async () => {
  const { send, linear } = await start();
  const { body } = await send('POST', '/test', { apiKey });
  expect(body).toMatchObject({ ok: true, message: 'Linear has 2 projects.' });
  expect(body.projects).toEqual([project, { id: 'project-2', name: 'Zed' }]);
  expect(linear.requests[0]?.init.redirect).toBe('error');
  expect((await send('GET', '/config')).body).toEqual({ hasApiKey: false });
});

it('says when Linear refuses the key', async () => {
  const { send } = await start();
  const { body } = await send('POST', '/test', { apiKey: 'wrong' });
  expect(body).toMatchObject({ ok: false, projects: [] });
  expect(body.message).toContain('refused the API key');
});

it('files a report with its labels, the page and the version', async () => {
  const { send, linear } = await start();
  await send('PATCH', '/config', { apiKey, project });
  const { status, body } = await send('POST', '', report);
  expect(status).toBe(201);
  expect(body).toEqual({ identifier: 'DEV-500', url: 'https://linear.app/x/issue/DEV-500' });
  expect(linear.input('issueCreate')).toEqual({
    teamId: 'team-1',
    projectId: 'project-1',
    title: 'The queue is stuck',
    labelIds: ['report', 'bug'],
    description: [
      'It stays at 99%.',
      '---',
      'Sent from ArrHub.\n- Version: `1.2.3`\n- Page: `/queue`\n- Browser: `Firefox  on  Android`',
    ].join('\n\n'),
  });
  expect(linear.input('issueLabelCreate')).toBeUndefined();
});

it("makes the report label when missing, and ignores another team's", async () => {
  const others = [{ ...reportLabel, team: { id: 'team-2' } }];
  const { send, linear } = await start(fakeLinear(others));
  await send('PATCH', '/config', { apiKey, project });
  expect((await send('POST', '', { kind: 'feature', title: 'Dark posters' })).status).toBe(201);
  expect(linear.input('issueLabelCreate')).toEqual({ name: 'In-app report', teamId: 'team-1' });
  expect(linear.input('issueCreate')).toMatchObject({ labelIds: ['new-label'] });
});

it('answers 409 until Linear is set up, and asks Linear nothing', async () => {
  const { send, linear } = await start();
  await send('PATCH', '/config', { apiKey });
  expect((await send('POST', '', report)).status).toBe(409);
  expect(linear.requests).toEqual([]);
});

it("passes on Linear's reason, and never the key", async () => {
  const refuse = ({ query }: Sent) =>
    query.includes('issueCreate')
      ? Response.json(
          {
            errors: [
              { message: 'limit', extensions: { userPresentableMessage: 'Issue limit reached' } },
            ],
          },
          { status: 400 },
        )
      : undefined;
  const { send, lines } = await start(fakeLinear(undefined, refuse));
  await send('PATCH', '/config', { apiKey, project });
  const { status, body } = await send('POST', '', report);
  expect(status).toBe(502);
  expect(body.title).toBe('Linear said: Issue limit reached');
  expect(lines.join('\n')).not.toContain(apiKey);
});

it('refuses a page with a query, which can hold a title', async () => {
  const { send } = await start();
  expect((await send('POST', '', { ...report, page: '/search?q=Dune' })).status).toBe(400);
});

it('takes a few a day from a member, unnamed and without a link to Linear', async () => {
  const { app, send, linear, pairDevice } = await start();
  const { headers } = pairDevice(undefined, { role: 'member', canDownload: true });
  const sendAsMember = () =>
    app.inject({ method: 'POST', url: '/api/feedback', headers, payload: report });
  expect((await sendAsMember()).json()).toMatchObject({
    status: 409,
    title: 'Feedback is not set up on this server yet. Tell whoever runs it.',
  });
  await send('PATCH', '/config', { apiKey, project });
  const first = await sendAsMember();
  expect(first.statusCode).toBe(201);
  expect(first.json()).toEqual({ identifier: 'DEV-500' });
  expect(linear.input('issueCreate')?.description).toContain('- From: a member, not the admin');
  for (let count = 1; count < 10; count += 1) await sendAsMember();
  expect((await sendAsMember()).statusCode).toBe(429);
  expect((await send('POST', '', report)).status).toBe(201);
  const config = await app.inject({ url: '/api/feedback/config', headers });
  expect(config.statusCode).toBe(403);
});
