import {
  encodeEventId,
  encodeServerEvent,
  eventRoutes,
  eventStreamHeartbeat,
} from '@arrhub/contracts';
import { defineFeature } from '../../app/feature.js';
import type { ServerEvent } from '@arrhub/contracts';
import { roleHere } from '../../auth/auth.js';
import type { EventBus } from '../../events/event-bus.js';
import { hideFoldersInEvent } from '../library/hide-folders.js';

// The contract promises one at least every 15 seconds.
const heartbeatMs = 10_000;
// A client this far behind is gone or stuck. It can reconnect and have the rest replayed.
const maxWaitingBytes = 1024 * 1024;

/** What a person who isn't an admin hears of, without folders. The rest is for whoever runs it. */
const forEveryone: ReadonlySet<ServerEvent['type']> = new Set([
  'resync',
  'copy_progress',
  'request_changed',
  'queue_progress',
  'grab',
  'import_done',
  'language_check',
  'search_progress',
]);

/** Where the stream starts: now, or where the client was, with what it has missed since. */
const openingOf = (
  events: EventBus,
  lastEventId: string | undefined,
  heard: (event: ServerEvent) => ServerEvent | undefined,
): string => {
  const { currentId } = events;
  if (!lastEventId) return encodeEventId(currentId);
  const missed = events.since(lastEventId);
  if (!missed) return encodeEventId(currentId) + encodeServerEvent(currentId, { type: 'resync' });
  // Not the current id: a connection lost right after it would skip the replay.
  return (
    encodeEventId(lastEventId) +
    missed
      .map(({ id, event }) => {
        const mine = heard(event);
        return mine ? encodeServerEvent(id, mine) : '';
      })
      .join('')
  );
};

export default defineFeature(({ route, app, auth, events }) => {
  const endings = new Set<() => void>();
  // An open stream would otherwise keep the server from closing.
  app.addHook('preClose', () => {
    for (const end of endings) end();
    return Promise.resolve();
  });

  route(eventRoutes.stream).handle((_input, request, reply) => {
    // By role as it was at the start. A change of role ends the stream, below.
    const role = roleHere(request);
    /** The event as they may hear it, or nothing when it isn't for them. */
    const heard = (event: ServerEvent) => {
      if (role === 'admin') return event;
      return forEveryone.has(event.type) ? hideFoldersInEvent(event) : undefined;
    };
    reply.hijack();
    const stream = reply.raw;
    // The client may have left while its token was checked, and then nothing would end this.
    if (stream.destroyed) return reply;

    stream.writeHead(200, {
      'content-type': 'text/event-stream',
      'cache-control': 'no-store',
      // Nothing else uses this connection, so it closes when the stream ends.
      connection: 'close',
      // Stops nginx from holding events back.
      'x-accel-buffering': 'no',
    });
    const send = (text: string) => {
      if (stream.destroyed || stream.writableEnded) return;
      if (stream.writableLength > maxWaitingBytes) stream.destroy();
      else stream.write(text);
    };
    const end = () => {
      stream.end();
    };
    const lastEventId = request.headers['last-event-id'];
    send(openingOf(events, typeof lastEventId === 'string' ? lastEventId : undefined, heard));

    const unsubscribe = events.subscribe(({ id, event }) => {
      const mine = heard(event);
      if (mine) send(encodeServerEvent(id, mine));
    });
    const heartbeat = setInterval(() => {
      // A stream can outlive its token, so check that the device is still welcome.
      auth.check(request, 'device', eventRoutes.stream.access).then((caller) => {
        if (roleHere(request, caller) === role) send(eventStreamHeartbeat);
        else end();
      }, end);
    }, heartbeatMs);
    endings.add(end);
    stream.on('close', () => {
      clearInterval(heartbeat);
      unsubscribe();
      endings.delete(end);
    });
    return reply;
  });
});
