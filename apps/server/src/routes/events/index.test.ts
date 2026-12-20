import { connect } from 'node:net';
import type { AddressInfo } from 'node:net';
import { encodeEventId, encodeServerEvent, eventStreamHeartbeat } from '@arrhub/contracts';
import type { ServerEvent } from '@arrhub/contracts';
import { createClient } from '@arrhub/contracts/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { defineFeature } from '../../app/feature.js';
import type { EventBus } from '../../events/event-bus.js';
import { adminToken, asAdmin, createTestApp } from '../../testing/app.js';
import events from './index.js';

const cleanups: (() => unknown)[] = [];
afterEach(async () => {
  vi.useRealTimers();
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

const disk = (freeBytes: number, path = '/media'): ServerEvent => ({
  type: 'disk_space',
  disks: [{ path, freeBytes, totalBytes: 1000 }],
});

const startServer = async () => {
  let bus: EventBus | undefined;
  const grabBus = defineFeature((context) => {
    bus = context.events;
  });
  const server = await createTestApp({ features: { grabBus, events } });
  if (!bus) throw new Error('the feature did not run');
  const baseUrl = await server.app.listen({ host: '127.0.0.1', port: 0 });
  cleanups.push(() => server.app.close());

  /** Opens the stream, and collects its text. */
  const open = async (headers: Record<string, string> = asAdmin) => {
    const controller = new AbortController();
    cleanups.push(() => {
      controller.abort();
    });
    const response = await fetch(`${baseUrl}/api/events`, { headers, signal: controller.signal });
    const stream = { response, controller, text: '', ended: false };
    void (async () => {
      const decoder = new TextDecoder();
      for await (const chunk of response.body ?? []) {
        stream.text += decoder.decode(chunk as Uint8Array, { stream: true });
      }
      stream.ended = true;
    })().catch(() => undefined);
    return stream;
  };
  return { ...server, bus, baseUrl, open };
};

describe('GET /api/events', () => {
  it('needs a token', async () => {
    const { open } = await startServer();
    expect((await open({})).response.status).toBe(401);
  });

  it('sends the current id first, and then events as they happen', async () => {
    const { bus, open } = await startServer();
    bus.publish(disk(1));
    const opening = encodeEventId(bus.currentId);
    const stream = await open();
    expect(stream.response.headers.get('content-type')).toBe('text/event-stream');
    await expect.poll(() => stream.text).toBe(opening);
    bus.publish(disk(2));
    await expect.poll(() => stream.text).toBe(opening + encodeServerEvent(bus.currentId, disk(2)));
  });

  it('replays what was missed, from where the client was', async () => {
    const { bus, open } = await startServer();
    const before = bus.currentId;
    bus.publish(disk(1));
    const first = bus.currentId;
    bus.publish(disk(2));
    const stream = await open({ ...asAdmin, 'last-event-id': before });
    await expect
      .poll(() => stream.text)
      .toBe(
        encodeEventId(before) +
          encodeServerEvent(first, disk(1)) +
          encodeServerEvent(bus.currentId, disk(2)),
      );
  });

  it('asks for a resync after a restart', async () => {
    const earlier = await startServer();
    earlier.bus.publish(disk(1));
    const { bus, open } = await startServer();
    bus.publish(disk(2));
    const stream = await open({ ...asAdmin, 'last-event-id': earlier.bus.currentId });
    const id = bus.currentId;
    await expect
      .poll(() => stream.text)
      .toBe(encodeEventId(id) + encodeServerEvent(id, { type: 'resync' }));
  });

  it('works with the client of the contract', async () => {
    const { bus, baseUrl } = await startServer();
    const seen: ServerEvent[] = [];
    const connected = vi.fn();
    const stop = createClient({ baseUrl, token: adminToken }).subscribe(
      (event) => seen.push(event),
      { onConnectedChange: connected },
    );
    cleanups.push(stop);
    await expect.poll(() => connected.mock.calls).toEqual([[true]]);
    bus.publish(disk(1));
    await expect.poll(() => seen).toEqual([disk(1)]);
  });

  it('sends heartbeats, and ends once the device is revoked', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    const { database, open, pairDevice } = await startServer();
    const { device, headers } = pairDevice();
    const stream = await open(headers);
    vi.advanceTimersByTime(15_000);
    await vi.waitFor(() => {
      expect(stream.text.endsWith(eventStreamHeartbeat)).toBe(true);
    });
    database.devices.revoke(device.id);
    vi.advanceTimersByTime(15_000);
    await vi.waitFor(() => {
      expect(stream.ended).toBe(true);
    });
  });

  it('forgets a client that left', async () => {
    const { bus, open } = await startServer();
    const stopped = vi.fn();
    const subscribe = bus.subscribe.bind(bus);
    vi.spyOn(bus, 'subscribe').mockImplementation((listener) => {
      const stop = subscribe(listener);
      return () => {
        stop();
        stopped();
      };
    });
    const stream = await open();
    expect(stopped).not.toHaveBeenCalled();
    stream.controller.abort();
    await expect.poll(() => stopped.mock.calls.length).toBe(1);
  });

  it('drops a client that stopped reading, without holding up the others', async () => {
    const { app, bus, open } = await startServer();
    const { port } = app.server.address() as AddressInfo;
    const stuck = connect(port, '127.0.0.1');
    stuck.on('error', () => undefined);
    cleanups.push(() => stuck.destroy());
    stuck.write(
      `GET /api/events HTTP/1.1\r\nHost: x\r\nAuthorization: Bearer ${adminToken}\r\n\r\n`,
    );
    await new Promise((resolve) => stuck.once('data', resolve));
    stuck.pause();
    const healthy = await open();
    const connections = () =>
      new Promise<number>((resolve) => {
        app.server.getConnections((_, count) => {
          resolve(count);
        });
      });
    const before = await connections();
    // Enough to fill every buffer between the two.
    const large = 'x'.repeat(1024 * 1024);
    for (let count = 0; count < 40; count += 1) {
      bus.publish(disk(count, large));
      await expect.poll(() => healthy.text.includes(`"freeBytes":${String(count)},`)).toBe(true);
      healthy.text = '';
    }
    await expect.poll(connections).toBe(before - 1);
  }, 30_000);

  it('ends with the server, without waiting for anyone', async () => {
    const { app, open } = await startServer();
    const stream = await open();
    const started = performance.now();
    await app.close();
    expect(performance.now() - started).toBeLessThan(2_000);
    await expect.poll(() => stream.ended).toBe(true);
  });
});
