import { createServer } from 'node:http';
import type { RequestListener } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, expect, it } from 'vitest';
import { createAddressCheck } from './check.js';

const closers: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const close of closers.splice(0)) await close();
});

/** A fake server on loopback. Returns its address. */
const serve = async (listener: RequestListener) => {
  const server = createServer(listener);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  closers.push(
    () =>
      new Promise((resolve) => {
        server.closeAllConnections();
        server.close(() => {
          resolve();
        });
      }),
  );
  return `http://127.0.0.1:${String((server.address() as AddressInfo).port)}`;
};

const json = (body: unknown, status = 200): RequestListener => {
  return (request, response) => {
    response.writeHead(request.url === '/api/health' ? status : 404, {
      'Content-Type': 'application/json',
    });
    response.end(JSON.stringify(body));
  };
};

it('says an ArrHub that answers is up, and asks its health from the root', async () => {
  const address = await serve(json({ status: 'ok' }));
  expect(await createAddressCheck()(`${address}/some/page`)).toEqual({ ok: true });
});

it('says why an address fails', async () => {
  const check = createAddressCheck({ cacheMs: 0, timeoutMs: 200 });
  const broken = await serve(json({ status: 'ok' }, 502));
  expect(await check(broken)).toEqual({ ok: false, message: `${broken} answered 502` });
  const other = await serve(json({ hello: 'world' }));
  expect(await check(other)).toEqual({ ok: false, message: `${other} is not ArrHub` });
  const silent = await serve(() => undefined);
  expect(await check(silent)).toEqual({ ok: false, message: `${silent} didn't answer` });
  expect(await check('nonsense')).toEqual({ ok: false, message: 'nonsense is not an address' });
});

it('keeps a result for a while, per address', async () => {
  let calls = 0;
  const address = await serve((request, response) => {
    calls += 1;
    json({ status: 'ok' })(request, response);
  });
  let now = 0;
  const check = createAddressCheck({ cacheMs: 1_000, now: () => now });
  await check(address);
  now = 999;
  await check(address);
  expect(calls).toBe(1);
  now = 1_000;
  await check(address);
  expect(calls).toBe(2);
  await check(`${address}/`);
  expect(calls).toBe(3);
});
