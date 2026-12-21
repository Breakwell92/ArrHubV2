// The phase 2 gate: anime lands in the right dub. On the phase 1 stack, with the AI stage mocked by
// a fake OpenAI-compatible model in this process, for one anime of four episodes:
//
// 1. "English preferred" picks the real dub over a Japanese-only "Dual-Audio" release and a
//    subs-only English-translated one, and the search screen shows why.
// 2. A dub that is Japanese inside is caught by the downloaded-file check (stage 5), blocklisted,
//    and replaced by a new grab.
// 3. With the model switched off, the shortlist waits in Needs attention, or with "Auto-pick
//    closest match" on, the top of it is grabbed.
// 4. A grab through grab_release over MCP asks the person first.
//
// The tests run in order. Each sets the settings it relies on, so one that fails leaves the next
// a fair start, but the later ones expect the earlier episodes to be done.
import type { QueueItem } from '@arrhub/contracts';
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { stack } from '../src/context.js';
import { phase2Context } from './context.js';
import { startFakeAi } from './fake-ai.js';
import type { FakeAi } from './fake-ai.js';
import { anime, metadataCanary, releases } from './releases.js';
import type { Phase2Release } from './releases.js';

/** The MCP revision the server is built against: `mcpProtocolVersion` in packages/mcp. */
const mcpProtocolVersion = '2026-07-28';

async function api<T = unknown>(path: string, method = 'GET', body?: unknown): Promise<T> {
  const response = await fetch(`${stack.serverUrl}${path}`, {
    method,
    ...(body !== undefined && {
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    }),
  });
  const text = await response.text();
  if (!response.ok) {
    throw new Error(`${method} ${path} answered ${String(response.status)}: ${text}`);
  }
  return (text === '' ? undefined : JSON.parse(text)) as T;
}

interface Page_<T> {
  items: T[];
  total: number;
}

interface AttentionEntry {
  id: string;
  kind: string;
  titleId?: string;
  releaseId?: string;
  message: string;
  resolved: boolean;
  offers: { releaseId: string }[];
  releases: { id: string; releaseName: string }[];
}

const titleId = () => phase2Context().titleId;
const episodeId = (number: number) => {
  const id = phase2Context().episodeIds[number];
  if (!id) throw new Error(`Episode ${String(number)} was not seeded`);
  return id;
};

// The queue leaves imported downloads out unless asked for every status.
const allStatuses = [
  'queued',
  'downloading',
  'seeding',
  'paused',
  'stalled',
  'checking',
  'error',
  'complete',
  'imported',
];
const queue = async (): Promise<QueueItem[]> =>
  (
    await api<Page_<QueueItem>>(
      `/api/queue?pageSize=100&${allStatuses.map((status) => `status=${status}`).join('&')}`,
    )
  ).items;

/** The download of a release, found by the torrent's name, which is its file's. */
const downloadOf = async (release: Phase2Release): Promise<QueueItem | undefined> =>
  (await queue()).find(({ torrentName }) => torrentName.startsWith(release.releaseName));

/** Waits until a release has downloaded and been imported, and answers its queue item. */
async function waitForImport(release: Phase2Release): Promise<QueueItem> {
  try {
    await expect
      .poll(async () => (await downloadOf(release))?.importResult?.status, {
        message: `${release.releaseName} is imported`,
        timeout: 180_000,
        intervals: [1000],
      })
      .toBe('imported');
  } catch (error) {
    // What the server did instead, for the failure report.
    const attention = await api('/api/attention?pageSize=100').catch(String);
    const downloads = (await queue()).map(({ torrentName, status }) => ({ torrentName, status }));
    console.log(JSON.stringify({ waitingFor: release.releaseName, downloads, attention }, null, 1));
    // A search by hand for the same episode lists why each release was turned down.
    const episode = Object.entries(phase2Context().episodeIds).find(([number]) =>
      release.releaseName.includes(` - ${number.padStart(2, '0')} `),
    )?.[1];
    if (episode) {
      const { id } = await api<{ id: string }>('/api/searches', 'POST', {
        titleId: titleId(),
        episodeId: episode,
      });
      let search: { status: string; rejected?: unknown; entries?: unknown } = { status: 'running' };
      for (let tries = 0; tries < 90 && search.status !== 'done'; tries += 1) {
        await new Promise((done) => setTimeout(done, 1000));
        search = await api(`/api/searches/${id}`);
      }
      console.log(JSON.stringify({ entries: search.entries, rejected: search.rejected }, null, 1));
    }
    throw error;
  }
  const item = await downloadOf(release);
  if (!item) throw new Error(`${release.releaseName} left the queue`);
  return item;
}

const openAttention = async (kind?: string): Promise<AttentionEntry[]> =>
  (
    await api<Page_<AttentionEntry>>(
      `/api/attention?resolved=false&pageSize=100${kind ? `&kind=${kind}` : ''}`,
    )
  ).items.filter((item) => item.titleId === titleId());

const libraryPaths = async (): Promise<string[]> =>
  (await api<{ files: { path: string }[] }>(`/api/library/${titleId()}`)).files.map(
    ({ path }) => path,
  );

/** Nothing the fake model was sent holds the title's metadata. */
const expectNoMetadataSentTo = (ai: FakeAi) => {
  for (const { body } of ai.requests) expect(body).not.toContain(metadataCanary);
};

let ai: FakeAi;

test.beforeAll(async () => {
  ai = await startFakeAi();
  await api('/api/language/settings', 'PATCH', { animeDefault: 'english_preferred' });
  await api('/api/ai/settings', 'PATCH', {
    local: { protocol: 'openai', baseUrl: ai.baseUrl, model: ai.model },
    fallback: 'none',
    timeoutSeconds: 20,
    autoGrab: 'when_confident',
    autoPickClosest: true,
  });
  // The server reaches the fake model, and nothing else.
  const check = await api<{ ok: boolean; message?: string }>('/api/ai/test', 'POST', {
    endpoint: 'local',
  });
  expect(check, JSON.stringify(check)).toMatchObject({ ok: true });
});

test.afterAll(async () => {
  await ai.close();
});

let problems: string[] = [];
test.beforeEach(({ page }) => {
  problems = [];
  page.on('pageerror', (error) => problems.push(error.message));
});
test.afterEach(() => {
  expect(problems).toEqual([]);
});

/** Opens a release's "why" drawer from its language badge, checks it, and closes it again. */
async function checkWhy(page: Page, card: ReturnType<Page['locator']>, check: () => Promise<void>) {
  await card.getByRole('button', { name: /^Language: .*Why\?$/ }).click();
  await expect(page.getByTestId('verdict-drawer')).toBeVisible();
  await check();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('verdict-drawer')).toHaveCount(0);
}

test('English preferred: the dub is picked over Dual-Audio and subtitles, and search says why', async ({
  page,
}) => {
  const { dub, subsOnly, dualAudioTrap } = releases;
  await page.goto(`/search?titleId=${titleId()}&episodeId=${episodeId(1)}`);
  await expect(
    page.getByRole('heading', { level: 2, name: new RegExp(anime.title) }),
  ).toBeVisible();
  await expect(page.getByRole('button', { name: 'Search again' })).toBeEnabled({ timeout: 90_000 });

  // Ranked by language first: the dub has the fewest seeders, the trap the most.
  const cards = page.getByRole('region', { name: 'Shortlist' }).locator('[data-release]');
  await expect(cards).toHaveCount(3);
  const [dubCard, subsCard, trapCard] = [cards.nth(0), cards.nth(1), cards.nth(2)];
  await expect(dubCard).toContainText(dub.releaseName);
  await expect(subsCard).toContainText(subsOnly.releaseName);
  await expect(trapCard).toContainText(dualAudioTrap.releaseName);

  // V2's pick is the dub, picked by the (fake) model, which says why on the card.
  await expect(dubCard).toContainText("V2's pick");
  await expect(dubCard).toContainText(/English dub confirmed/);
  await expect(subsCard).not.toContainText("V2's pick");
  expect(ai.requests.some(({ task }) => task === 'pick')).toBe(true);

  // Each badge says what the engine made of it, against "English preferred".
  await expect(
    dubCard.getByRole('button', { name: /^Language: English audio,/ }),
  ).toHaveAccessibleName(/What you want\. Why\?$/);
  await expect(
    subsCard.getByRole('button', { name: /^Language: Subtitles only,/ }),
  ).toHaveAccessibleName(/Japanese audio, English subtitles\. Your fallback\. Why\?$/);
  await expect(trapCard.getByRole('button', { name: /^Language: Unsure,/ })).toBeVisible();

  // Why: the dub's name says English audio, and the model's reason is there too.
  const drawer = page.getByTestId('verdict-drawer');
  await checkWhy(page, dubCard, async () => {
    await expect(drawer).toContainText('Why this language');
    await expect(drawer.getByTestId('pick-reason')).toContainText('Picked by the AI model');
    await expect(drawer.getByTestId('pick-reason')).toContainText(/English dub confirmed/);
    await expect(drawer.locator('[data-stage="release_name"][data-decided]')).toContainText(
      'English audio',
    );
  });
  // Why not the trap: its name claims Japanese and English, but its details page lists Japanese.
  await checkWhy(page, trapCard, async () => {
    await expect(drawer.locator('[data-stage="release_name"]')).toContainText(
      'Japanese and English audio',
    );
    const details = drawer.locator('[data-stage="indexer_metadata"][data-decided]');
    await expect(details).toContainText('Japanese audio, English subtitles');
    await expect(details).toContainText('MediaInfo on the details page');
  });

  // Grab the pick, and the downloaded file passes the check as English.
  await dubCard.getByRole('button', { name: `Grab ${dub.releaseName}` }).click();
  const dialog = page.getByRole('alertdialog');
  await dialog.getByRole('button', { name: 'Grab', exact: true }).click();
  await expect(page.getByText('Sent to the download client')).toBeVisible();
  const imported = await waitForImport(dub);
  expect(imported.importResult?.verdict).toMatchObject({
    audioLanguages: ['en'],
    decidingStage: 'downloaded_file_check',
  });
  expect((await libraryPaths()).some((path) => path.includes('S01E01'))).toBe(true);
  expectNoMetadataSentTo(ai);
});

test('a dub that is Japanese inside is caught at download, blocklisted and replaced', async ({
  page,
}) => {
  const { mislabelled, replacement } = releases;
  await api('/api/ai/settings', 'PATCH', { autoPickClosest: true, autoGrab: 'when_confident' });
  await api('/api/searches/automatic', 'POST', { titleId: titleId(), episodeId: episodeId(2) });

  // The mislabelled release looks best, so it is grabbed. Its file's audio is tagged Japanese,
  // so stage 5 fails it, sure, and it is blocklisted as the wrong language...
  await expect
    .poll(
      async () =>
        (
          await api<Page_<{ releaseName: string; reason: string }>>(
            `/api/blocklist?titleId=${titleId()}`,
          )
        ).items.map(({ releaseName, reason }) => `${reason}: ${releaseName}`),
      { timeout: 180_000, intervals: [1000] },
    )
    .toContain(`bad_language: ${mislabelled.releaseName}`);
  const [failed] = await openAttention('failed_check');
  expect(failed?.releases.map(({ releaseName }) => releaseName)).toEqual([mislabelled.releaseName]);
  expect(failed?.message).toMatch(
    /^The file has Japanese audio and no subtitles, but English audio.* is wanted\. Blocklisted, and searching again$/,
  );
  const history = await api<Page_<{ type: string; message: string }>>(
    `/api/history?titleId=${titleId()}&type=language_check_failed`,
  );
  expect(history.items.map(({ message }) => message)).toContainEqual(
    expect.stringMatching(/Wrong claim by HoshiDub$/),
  );

  // ...and the search again grabs the real dub, which lands in the library.
  const replaced = await waitForImport(replacement);
  expect(replaced.pick).toMatchObject({
    pickedBy: 'ai',
    reason: expect.stringMatching(/English dub confirmed/),
  });
  expect(replaced.importResult?.verdict?.audioLanguages).toEqual(['en']);
  expect((await libraryPaths()).filter((path) => path.includes('S01E02'))).toHaveLength(1);
  expect((await downloadOf(mislabelled))?.importResult?.status).not.toBe('imported');

  // Needs attention shows the failed check, with the choice to keep it anyway.
  await page.goto('/attention');
  const card = page.locator('[data-kind="failed_check"]').filter({ hasText: anime.title });
  await expect(card).toContainText('Failed the language check');
  await expect(card.getByTestId('message')).toContainText('The file has Japanese audio');
  await expect(card.locator('[data-action="keep_anyway"]')).toBeVisible();
  expectNoMetadataSentTo(ai);
});

test('with the model switched off, the shortlist waits for a choice, or the top is auto-picked', async ({
  page,
}) => {
  const { dubWithoutAi, subsOnlyWithoutAi } = releases;
  // Switched off: the address is still set, but nothing answers there.
  await ai.close();
  await api('/api/ai/settings', 'PATCH', { autoPickClosest: false });
  await api('/api/searches/automatic', 'POST', { titleId: titleId(), episodeId: episodeId(3) });

  await expect
    .poll(async () => (await openAttention('ai_unreachable')).length, { timeout: 90_000 })
    .toBe(1);
  const [waiting] = await openAttention('ai_unreachable');
  expect(waiting?.message).toMatch(/^No AI answered .* Auto-pick closest match is off/);
  expect(waiting?.releases.map(({ releaseName }) => releaseName).sort()).toEqual(
    [dubWithoutAi.releaseName, subsOnlyWithoutAi.releaseName].sort(),
  );
  expect(await downloadOf(dubWithoutAi)).toBeUndefined();

  await page.goto('/attention');
  const card = page.locator('[data-kind="ai_unreachable"]').filter({ hasText: anime.title });
  await expect(card).toContainText("The AI model didn't answer");
  await expect(card).toContainText(dubWithoutAi.releaseName);
  await expect(card).toContainText(subsOnlyWithoutAi.releaseName);

  // With "Auto-pick closest match" on, the same search grabs the top of the shortlist by the rules.
  await api('/api/ai/settings', 'PATCH', { autoPickClosest: true });
  await api('/api/searches/automatic', 'POST', { titleId: titleId(), episodeId: episodeId(3) });
  const picked = await waitForImport(dubWithoutAi);
  expect(picked.pick).toMatchObject({
    pickedBy: 'rules',
    reason: expect.stringMatching(/^The top rule score, \d+ of 100, as no AI answered/),
  });
  expect(await downloadOf(subsOnlyWithoutAi)).toBeUndefined();
});

test('a grab through grab_release over MCP asks the person first', async () => {
  const release = releases.subsOnlyOverMcp;
  const { token } = await api<{ token: string }>('/api/ai/mcp/token', 'POST');
  const asked: string[] = [];
  // The person says no, then yes.
  const answers = [
    { action: 'decline' as const },
    { action: 'accept' as const, content: { confirm: true } },
  ];
  const client = new Client(
    { name: 'arrhub-e2e', version: '1.0.0' },
    {
      versionNegotiation: { mode: { pin: mcpProtocolVersion } },
      capabilities: { elicitation: { form: {} } },
      logger: {},
    },
  );
  client.setRequestHandler('elicitation/create', (request) => {
    asked.push(request.params.message);
    const answer = answers.shift();
    if (!answer) throw new Error('Asked more often than expected');
    return Promise.resolve(answer);
  });
  await client.connect(
    new StreamableHTTPClientTransport(new URL(`${stack.serverUrl}/mcp`), {
      authProvider: { token: () => Promise.resolve(token) },
    }),
  );
  try {
    const replies: unknown[] = [];
    const call = async (name: string, args: Record<string, unknown>) => {
      const reply = await client.callTool({ name, arguments: args });
      replies.push(reply);
      return {
        reply,
        text: reply.content.map((item) => (item.type === 'text' ? item.text : '')).join(''),
      };
    };

    let search = JSON.parse(
      (
        await call('search_releases', {
          titleId: titleId(),
          episodeId: episodeId(4),
          waitSeconds: 60,
        })
      ).text,
    ) as {
      searchId: string;
      done: boolean;
      shortlist: { id: string; name: string; match?: string }[];
    };
    for (let tries = 0; !search.done && tries < 3; tries += 1) {
      search = JSON.parse(
        (await call('search_releases', { searchId: search.searchId, waitSeconds: 60 })).text,
      ) as typeof search;
    }
    const listed = search.shortlist.find(({ name }) => name === release.releaseName);
    // Only a fallback, so even "grab when confident" asks.
    expect(listed?.match).toBe('fallback');
    const args = { searchId: search.searchId, releaseId: listed?.id };

    const declined = await call('grab_release', args);
    expect(declined.text).toBe('The user did not confirm, so nothing changed.');
    expect(asked).toHaveLength(1);
    expect(asked[0]).toMatch(/^Grab this release\? /);
    expect(asked[0]).toContain(release.releaseName);
    expect(await downloadOf(release)).toBeUndefined();

    const accepted = await call('grab_release', args);
    expect(accepted.reply.structuredContent).toMatchObject({
      grabbed: true,
      name: release.releaseName,
      asked: true,
    });
    expect(asked).toHaveLength(2);

    // Japanese audio and English subtitles: the fallback, so the file passes the check.
    const imported = await waitForImport(release);
    expect(imported.importResult?.verdict).toMatchObject({
      audioLanguages: ['ja'],
      subtitleLanguages: ['en'],
    });

    for (const sent of [...replies, ...asked]) {
      const json = JSON.stringify(sent);
      expect(json).not.toContain(metadataCanary);
      expect(json).not.toContain('magnet:');
      expect(json).not.toContain('/download/');
    }
  } finally {
    await client.close();
  }
});
