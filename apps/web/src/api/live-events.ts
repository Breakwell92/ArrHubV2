import type { ServerEvent } from '@arrhub/contracts';
import { getCurrentScope, onScopeDispose, readonly, shallowRef } from 'vue';
import { api } from './index';

export type ServerEventType = ServerEvent['type'];
export type ServerEventOf<Type extends ServerEventType> = Extract<ServerEvent, { type: Type }>;

// Reconnecting often takes a second or two, which isn't worth showing.
const pausedAfterMs = 5000;

const handlers = new Map<ServerEventType, Set<(event: never) => void>>();
const paused = shallowRef(false);

/** True once live updates have been gone for a few seconds. */
export const livePaused = readonly(paused);

const dispatch = (event: ServerEvent) => {
  for (const handler of handlers.get(event.type) ?? []) {
    try {
      handler(event as never);
    } catch (error) {
      // Thrown into the client, it would look like a lost connection.
      reportError(error);
    }
  }
};

/**
 * Calls `handler` for each event of one type, until the component or store it was called in goes
 * away. Every caller shares the connection that the app layout keeps open.
 */
export const useServerEvent = <Type extends ServerEventType>(
  type: Type,
  handler: (event: ServerEventOf<Type>) => void,
) => {
  const ofType = handlers.get(type) ?? new Set();
  handlers.set(type, ofType);
  ofType.add(handler);
  const stop = () => {
    ofType.delete(handler);
  };
  if (getCurrentScope()) onScopeDispose(stop);
  return stop;
};

/** Opens the app's only event stream. The app layout calls this, so nothing else should. */
export const startLiveEvents = (): (() => void) => {
  let connected = false;
  let disconnect: () => void = () => undefined;
  let pausedTimer: ReturnType<typeof setTimeout> | undefined;

  const pauseSoon = () => {
    clearTimeout(pausedTimer);
    pausedTimer = setTimeout(() => {
      paused.value = true;
    }, pausedAfterMs);
  };

  const connect = () => {
    disconnect();
    let current = true;
    let first = true;
    const unsubscribe = api.subscribe(dispatch, {
      onConnectedChange: (isConnected) => {
        // A stream that was replaced still reports its own end.
        if (!current) return;
        connected = isConnected;
        if (!isConnected) {
          pauseSoon();
          return;
        }
        clearTimeout(pausedTimer);
        paused.value = false;
        // The client resumes by itself after a lost connection. A new stream can't know what it
        // missed, such as a change between a store's first fetch and now.
        if (first) dispatch({ type: 'resync' });
        first = false;
      },
    });
    disconnect = () => {
      current = false;
      unsubscribe();
    };
  };

  // The client waits up to 30 seconds between tries, which is too long to look at.
  const reconnect = () => {
    if (!connected && document.visibilityState === 'visible') connect();
  };

  pauseSoon();
  connect();
  document.addEventListener('visibilitychange', reconnect);
  window.addEventListener('online', reconnect);

  return () => {
    document.removeEventListener('visibilitychange', reconnect);
    window.removeEventListener('online', reconnect);
    disconnect();
    clearTimeout(pausedTimer);
    paused.value = false;
  };
};
