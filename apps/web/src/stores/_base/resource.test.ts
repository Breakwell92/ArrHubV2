import type { ServerEvent } from '@arrhub/contracts';
import { flushPromises } from '@vue/test-utils';
import { beforeEach, expect, it, vi } from 'vitest';
import { effectScope } from 'vue';
import { api } from '@/api';
import { startLiveEvents } from '@/api/live-events';
import { useResource } from './resource';

let send: (event: ServerEvent) => void;

beforeEach(() => {
  vi.spyOn(api, 'subscribe').mockImplementation((onEvent) => {
    send = onEvent;
    return () => undefined;
  });
  return startLiveEvents();
});

/** A load whose answers the test gives, in any order. */
const manual = () => {
  const requests: {
    signal: AbortSignal;
    resolve: (value: string[]) => void;
    reject: (reason: Error) => void;
  }[] = [];
  const load = (signal: AbortSignal) =>
    new Promise<string[]>((resolve, reject) => {
      requests.push({ signal, resolve, reject });
    });
  const answer = async (index: number, value: string[]) => {
    requests[index]?.resolve(value);
    await flushPromises();
  };
  return { requests, load, answer };
};

const show = (resource: { keepFresh: () => void }) => {
  const scope = effectScope();
  scope.run(() => {
    resource.keepFresh();
  });
  return () => {
    scope.stop();
  };
};

it('goes from loading to ready or empty', async () => {
  const { load, answer } = manual();
  const resource = useResource(load, { isEmpty: (items) => items.length === 0 });
  show(resource);
  expect(resource.state.value).toBe('loading');
  await answer(0, []);
  expect(resource.state.value).toBe('empty');
  void resource.refresh();
  await answer(1, ['a']);
  expect(resource.state.value).toBe('ready');
});

it('does not show an empty answer to an earlier query', async () => {
  const { load, requests, answer } = manual();
  const resource = useResource(load, {
    isEmpty: (items) => items.length === 0,
    answersQuery: true,
  });
  void resource.refresh();
  await answer(0, []);
  expect(resource.state.value).toBe('empty');
  void resource.refresh();
  expect(resource.state.value).toBe('loading');
  requests[1]?.reject(new Error('no'));
  await flushPromises();
  expect(resource.state.value).toBe('error');
  void resource.refresh();
  await answer(2, []);
  expect(resource.state.value).toBe('empty');
});

it('shows an error only when there is no older data', async () => {
  const { load, requests } = manual();
  const resource = useResource(load);
  const failure = new Error('no');
  const fail = async () => {
    void resource.refresh();
    requests.at(-1)?.reject(failure);
    await flushPromises();
  };
  await fail();
  expect(resource.state.value).toBe('error');
  resource.set(['a']);
  expect(resource.error.value).toBeUndefined();
  await fail();
  expect(resource.state.value).toBe('ready');
  expect(resource.error.value).toBe(failure);
});

it('ignores the answer to a request that was replaced', async () => {
  const { load, answer, requests } = manual();
  const resource = useResource(load);
  void resource.refresh();
  void resource.refresh();
  expect(requests[0]?.signal.aborted).toBe(true);
  await answer(1, ['new']);
  await answer(0, ['old']);
  expect(resource.data.value).toEqual(['new']);
  expect(resource.loading.value).toBe(false);

  void resource.refresh();
  resource.set(['from an event']);
  await answer(2, ['old']);
  expect(resource.data.value).toEqual(['from an event']);
});

it('refetches on events only while something shows it', async () => {
  const { load, answer, requests } = manual();
  const resource = useResource(load, { refetchOn: ['disk_space'] });
  send({ type: 'resync' });
  expect(requests).toHaveLength(0);
  const hide = show(resource);
  await answer(0, ['a']);
  send({ type: 'resync' });
  await answer(1, ['b']);
  send({ type: 'disk_space', disks: [] });
  expect(requests).toHaveLength(3);
  hide();
  expect(requests[2]?.signal.aborted).toBe(true);
  send({ type: 'resync' });
  expect(requests).toHaveLength(3);
});

it('finishes a request before refetching for a burst of events', async () => {
  const { load, answer, requests } = manual();
  const resource = useResource(load);
  show(resource);
  send({ type: 'resync' });
  send({ type: 'resync' });
  expect(requests).toHaveLength(1);
  await answer(0, ['a']);
  expect(requests).toHaveLength(2);
  await answer(1, ['b']);
  expect(requests).toHaveLength(2);
  expect(resource.data.value).toEqual(['b']);
});
