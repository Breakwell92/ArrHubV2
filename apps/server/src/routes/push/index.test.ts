import { createDecipheriv, createECDH, hkdfSync, randomBytes, randomUUID } from 'node:crypto';
import { PushMessageSchema } from '@arrhub/contracts';
import type { ImportResult, PushMessage, Title } from '@arrhub/contracts';
import { AttentionList } from '@arrhub/search';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { defineFeature } from '../../app/feature.js';
import type { FeatureContext } from '../../app/feature.js';
import { asAdmin, createTestApp } from '../../testing/app.js';
import { createPushFeature } from './index.js';
import { pushSettingsKey } from './sender.js';

const closers: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  for (const close of closers.splice(0)) await close();
});

/** A browser: it gives a subscription, and reads what is sent to it as RFC 8291 says. */
const createBrowser = (name: string) => {
  const ecdh = createECDH('prime256v1');
  const p256dh = ecdh.generateKeys();
  const auth = randomBytes(16);
  const derive = (key: Buffer, salt: Buffer, info: Buffer | string, length: number) =>
    Buffer.from(hkdfSync('sha256', key, salt, info, length));
  const read = (body: Buffer): PushMessage => {
    const salt = body.subarray(0, 16);
    const senderKey = body.subarray(21, 21 + body.readUInt8(20));
    const sealed = body.subarray(21 + senderKey.length);
    const info = Buffer.concat([Buffer.from('WebPush: info\0'), p256dh, senderKey]);
    const secret = derive(ecdh.computeSecret(senderKey), auth, info, 32);
    const key = derive(secret, salt, 'Content-Encoding: aes128gcm\0', 16);
    const nonce = derive(secret, salt, 'Content-Encoding: nonce\0', 12);
    const decipher = createDecipheriv('aes-128-gcm', key, nonce);
    decipher.setAuthTag(sealed.subarray(-16));
    const text = Buffer.concat([decipher.update(sealed.subarray(0, -16)), decipher.final()]);
    // A 2 marks the end, and zeros can follow it.
    return PushMessageSchema.parse(JSON.parse(text.subarray(0, text.lastIndexOf(2)).toString()));
  };
  return {
    read,
    subscription: {
      endpoint: `https://fcm.googleapis.com/fcm/send/${name}`,
      keys: { p256dh: p256dh.toString('base64url'), auth: auth.toString('base64url') },
    },
  };
};

const start = async ({ batchMs = 0, status = 201 } = {}) => {
  const requests: { url: string; init: RequestInit }[] = [];
  const answer = { status };
  const fetcher = vi.fn((url: string | URL | Request, init: RequestInit = {}) => {
    requests.push({ url: url instanceof Request ? url.url : String(url), init });
    return Promise.resolve(new Response(null, { status: answer.status }));
  });
  let context: FeatureContext | undefined;
  const probe = defineFeature((given) => {
    context = given;
  });
  const test = await createTestApp({
    features: { probe, push: createPushFeature({ fetch: fetcher, batchMs }) },
  });
  closers.push(() => test.app.close());
  if (!context) throw new Error('no context');
  const { database, events } = context;

  const send = async (
    method: 'GET' | 'PUT' | 'POST',
    path: string,
    payload?: object,
    headers: Record<string, string> = asAdmin,
  ) => {
    const response = await test.app.inject({
      method,
      url: `/api/push${path}`,
      headers,
      ...(payload && { payload }),
    });
    return {
      status: response.statusCode,
      body: response.body === '' ? undefined : response.json<Record<string, unknown>>(),
    };
  };
  const addTitle = (title: string, mediaType: Title['mediaType'] = 'film') =>
    database.titles.create({
      mediaType,
      title,
      externalIds: mediaType === 'game' ? { igdb: randomUUID() } : { tmdb: randomUUID() },
      alternativeTitles: [],
      monitored: true,
      waitForMatch: false,
    });
  const importDone = (title: Title, more: Partial<ImportResult> = {}) => {
    events.publish({
      type: 'import_done',
      result: {
        id: randomUUID(),
        downloadItemId: randomUUID(),
        titleId: title.id,
        status: 'imported',
        files: [{ sourcePath: '/d/a.mkv', destinationPath: '/m/a.mkv', sizeBytes: 1 }],
        createdAt: new Date().toISOString(),
        ...more,
      } as ImportResult,
    });
  };
  const attention = new AttentionList({ store: database.attention, events });
  const settle = () => new Promise((resolve) => setTimeout(resolve, 40));
  const messagesTo = (browser: ReturnType<typeof createBrowser>) =>
    requests
      .filter(({ url }) => url === browser.subscription.endpoint)
      .map(({ init }) => browser.read(Buffer.from(init.body as Uint8Array)));
  return {
    ...test,
    send,
    addTitle,
    importDone,
    attention,
    events,
    settle,
    messagesTo,
    requests,
    answer,
  };
};

describe('subscriptions', () => {
  it('turns on every alert at first, then keeps what was chosen', async () => {
    const { send } = await start();
    const { subscription } = createBrowser('phone');
    const all = { alerts: ['download_finished', 'request', 'needs_attention'] };
    expect((await send('PUT', '/subscription', subscription)).body).toEqual(all);
    const chosen = { alerts: ['needs_attention'] };
    expect((await send('PUT', '/subscription', { ...subscription, ...chosen })).body).toEqual(
      chosen,
    );
    expect((await send('PUT', '/subscription', subscription)).body).toEqual(chosen);
  });

  it('refuses an address that is not a push service', async () => {
    const { send } = await start();
    const { subscription } = createBrowser('phone');
    const inside = { ...subscription, endpoint: 'https://192.168.1.1/admin' };
    expect((await send('PUT', '/subscription', inside)).status).toBe(400);
  });

  it('belongs to the signed-in device, and another cannot touch it', async () => {
    const { send, pairDevice, database, addTitle, importDone, settle, requests } = await start();
    const mine = pairDevice();
    const other = pairDevice();
    const { subscription } = createBrowser('phone');
    const { endpoint } = subscription;
    await send('PUT', '/subscription', subscription, mine.headers);
    expect(database.pushSubscriptions.get(endpoint)?.deviceId).toBe(mine.device.id);

    expect((await send('POST', '/subscription/test', { endpoint }, other.headers)).status).toBe(
      404,
    );
    await send('POST', '/subscription/remove', { endpoint }, other.headers);
    expect(database.pushSubscriptions.get(endpoint)).toBeDefined();

    database.devices.revoke(mine.device.id);
    importDone(addTitle('Alien'));
    await settle();
    expect(requests).toEqual([]);
  });

  it('makes new keys, and drops old subscriptions, when a restore lost the private key', async () => {
    const { database } = await start();
    const { subscription } = createBrowser('phone');
    database.pushSubscriptions.save({ ...subscription, alerts: [] });
    database.settings.set(pushSettingsKey, { publicKey: 'old' });
    const { pushKeysOf } = await import('./sender.js');
    const keys = pushKeysOf(database);
    expect(keys.publicKey).not.toBe('old');
    expect(pushKeysOf(database)).toEqual(keys);
    expect(database.pushSubscriptions.get(subscription.endpoint)).toBeUndefined();
  });
});

describe('who hears what', () => {
  it('tells a member only about what they asked for', async () => {
    const test = await start();
    const { send, pairDevice, database, addTitle, importDone, settle, messagesTo } = test;
    const [sam, alex, admin] = ['sam', 'alex', 'admin'].map(createBrowser) as [
      ReturnType<typeof createBrowser>,
      ReturnType<typeof createBrowser>,
      ReturnType<typeof createBrowser>,
    ];
    const member = { role: 'member', canDownload: true } as const;
    const samsPhone = pairDevice(undefined, member);
    await send('PUT', '/subscription', sam.subscription, samsPhone.headers);
    await send('PUT', '/subscription', alex.subscription, pairDevice(undefined, member).headers);
    await send('PUT', '/subscription', admin.subscription, pairDevice().headers);

    const title = addTitle('Alien');
    const request = database.titleRequests.create(samsPhone.memberId, title);
    if (!request) throw new Error('no request');
    const change = (status: 'waiting' | 'approved') => {
      test.events.publish({ type: 'request_changed', requestId: request.id, status });
    };
    change('waiting');
    await settle();
    database.titleRequests.decide(request.id, 'approved', title.id);
    change('approved');
    await settle();
    importDone(title);
    importDone(addTitle('Heat'));
    test.attention.raise({ kind: 'disk_space_low', message: 'Disk is full', offers: [] });
    await settle();

    expect(messagesTo(sam).map(({ title: name, body }) => `${name}: ${body}`)).toEqual([
      "Alien: Your request was approved. You'll hear when it is ready.",
      'Alien: Ready to watch',
    ]);
    expect(messagesTo(alex)).toEqual([]);
    expect(messagesTo(admin)).toHaveLength(4);
  });
});

describe('sending', () => {
  it('sends a test that only the browser can read, signed with the key it was given', async () => {
    const { send, requests, messagesTo } = await start();
    const browser = createBrowser('phone');
    const { endpoint } = browser.subscription;
    await send('PUT', '/subscription', browser.subscription);
    expect((await send('POST', '/subscription/test', { endpoint })).body).toEqual({ ok: true });
    expect(messagesTo(browser)).toEqual([expect.objectContaining({ title: 'ArrHub' })]);

    const { publicKey } = (await send('GET', '')).body as { publicKey: string };
    const headers = new Headers(requests[0]?.init.headers);
    expect(headers.get('authorization')).toMatch(new RegExp(`^vapid t=.+, k=${publicKey}$`));
    expect(headers.get('content-encoding')).toBe('aes128gcm');
    expect(headers.get('ttl')).toBe('86400');
    expect(requests[0]?.init.redirect).toBe('error');
  });

  it('forgets a browser that is gone, and keeps one whose service had a problem', async () => {
    const { send, answer, database, lines } = await start();
    const { subscription } = createBrowser('secret-address');
    const { endpoint } = subscription;
    await send('PUT', '/subscription', subscription);
    answer.status = 500;
    expect((await send('POST', '/subscription/test', { endpoint })).body).toMatchObject({
      ok: false,
      message: "The push service didn't take it: it answered 500",
    });
    expect(database.pushSubscriptions.get(endpoint)).toBeDefined();
    answer.status = 410;
    expect((await send('POST', '/subscription/test', { endpoint })).body).toMatchObject({
      ok: false,
    });
    expect(database.pushSubscriptions.get(endpoint)).toBeUndefined();
    expect(lines.join('')).not.toContain('secret-address');
  });

  it('sends nothing for an alert that is off', async () => {
    const { send, addTitle, importDone, settle, requests } = await start();
    const { subscription } = createBrowser('phone');
    await send('PUT', '/subscription', { ...subscription, alerts: ['needs_attention'] });
    importDone(addTitle('Alien'));
    await settle();
    expect(requests).toEqual([]);
  });
});

describe('what it says', () => {
  const subscribed = async (options?: Parameters<typeof start>[0]) => {
    const test = await start(options);
    const browser = createBrowser('phone');
    await test.send('PUT', '/subscription', browser.subscription);
    return { ...test, messages: () => test.messagesTo(browser) };
  };

  it('says a film is ready and opens it', async () => {
    const { addTitle, importDone, settle, messages } = await subscribed();
    const film = addTitle('Alien');
    importDone(film);
    await settle();
    expect(messages()).toEqual([
      {
        title: 'Alien',
        body: 'Ready to watch',
        tag: `title:${film.id}`,
        path: `/library/${film.id}`,
      },
    ]);
  });

  it('names an episode, and counts several', async () => {
    const { addTitle, importDone, settle, messages, database } = await subscribed();
    const series = addTitle('Severance', 'series');
    const episodes = database.episodes.upsert(
      series.id,
      [3, 4].map((episodeNumber) => ({ seasonNumber: 2, episodeNumber, monitored: true })),
    );
    const files = episodes.map(({ id, episodeNumber }) => {
      const destinationPath = `/m/s02e0${String(episodeNumber)}.mkv`;
      database.files.create({
        titleId: series.id,
        episodeIds: [id],
        path: destinationPath,
        sizeBytes: 1,
      });
      return { sourcePath: '/d/x.mkv', destinationPath, sizeBytes: 1 };
    });
    importDone(series, { files: files.slice(0, 1) });
    await settle();
    // As separate downloads that finish together.
    for (const file of files) importDone(series, { files: [file] });
    await settle();
    expect(messages().map(({ body }) => body)).toEqual([
      'Season 2 episode 3 is ready to watch',
      '2 episodes are ready to watch',
    ]);
  });

  it('puts many titles in one notification', async () => {
    const { addTitle, importDone, settle, messages } = await subscribed();
    for (const name of ['A', 'B', 'C', 'D']) importDone(addTitle(name));
    await settle();
    expect(messages().map(({ title }) => title)).toEqual(['4 downloads finished']);
  });

  it("never sends a game's IGDB name", async () => {
    const { addTitle, importDone, settle, messages, attention } = await subscribed();
    const game = addTitle('Name from IGDB', 'game');
    importDone(game);
    attention.raise({
      kind: 'approval_required',
      titleId: game.id,
      message: 'Name from IGDB is waiting',
      offers: [],
    });
    await settle();
    expect(messages().map(({ title }) => title)).toEqual(['A game', 'A game']);
    expect(JSON.stringify(messages())).not.toContain('IGDB');
  });

  it('tells about an item once, and not when it was dealt with meanwhile', async () => {
    const { settle, messages, attention } = await subscribed({ batchMs: 15 });
    const disk = { kind: 'disk_space_low' as const, message: '/media has 5 GB left', offers: [] };
    attention.raise(disk);
    await settle();
    expect(messages()).toMatchObject([
      { title: 'ArrHub needs your attention', body: '/media has 5 GB left', path: '/attention' },
    ]);
    attention.raise({ ...disk, message: '/media has 4 GB left' });
    const vpn = { kind: 'vpn_check_failed' as const, message: 'Not bound to wg0', offers: [] };
    attention.resolve(attention.raise(vpn).id);
    await settle();
    expect(messages()).toHaveLength(1);
  });

  it('leaves out wrong-language files a library scan finds', async () => {
    const { settle, addTitle, attention, requests } = await subscribed();
    const titleId = addTitle('Alien').id;
    attention.raise({ kind: 'library_mismatch', titleId, message: 'French only', offers: [] });
    await settle();
    expect(requests).toEqual([]);
  });

  it('tells about a failed import once, though it is tried again', async () => {
    const { addTitle, importDone, settle, messages } = await subscribed();
    const film = addTitle('Alien');
    const downloadItemId = randomUUID() as ImportResult['downloadItemId'];
    const failed = { downloadItemId, status: 'failed' as const, files: [], error: 'disk full' };
    importDone(film, failed);
    await settle();
    importDone(film, failed);
    await settle();
    expect(messages()).toMatchObject([{ title: 'Alien', path: '/queue' }]);
  });
});
