import { describe, expect, it, vi } from 'vitest';
import { canAsk, chooseOrigin, healthAnswers, whichAddress } from './addresses';

const lan = 'http://192.168.1.10:4848';
const tailscale = 'https://media.example.ts.net';
const both = { lan: `${lan}/`, tailscale };

/** Answers for the origins that are up, and records what was asked. */
const network = (...up: string[]) => {
  const asked: string[] = [];
  const answers = (origin: string) => {
    asked.push(origin);
    return Promise.resolve(up.includes(origin));
  };
  return { asked, answers };
};

it('knows which saved address a page is at', () => {
  expect(whichAddress(lan, both)).toBe('lan');
  expect(whichAddress(tailscale, both)).toBe('tailscale');
  expect(whichAddress('http://localhost:5173', both)).toBeUndefined();
  expect(whichAddress(lan, { lan: 'not an address' })).toBeUndefined();
});

it('never asks an http address from an https page', () => {
  expect(canAsk(tailscale, lan)).toBe(false);
  expect(canAsk(lan, tailscale)).toBe(true);
  expect(canAsk(tailscale, tailscale)).toBe(true);
});

describe('choosing an address', () => {
  it('stays home while home answers, without asking Tailscale', async () => {
    const { asked, answers } = network(lan, tailscale);
    expect(await chooseOrigin(lan, both, answers)).toBeUndefined();
    expect(asked).toEqual([lan]);
  });

  it('moves to Tailscale when home stops answering', async () => {
    const { asked, answers } = network(tailscale);
    expect(await chooseOrigin(lan, both, answers)).toBe(tailscale);
    expect(asked).toEqual([lan, tailscale]);
  });

  it('stays when neither answers', async () => {
    expect(await chooseOrigin(lan, both, network().answers)).toBeUndefined();
  });

  it('stays at an https Tailscale address, which may not ask home', async () => {
    const { asked, answers } = network(lan);
    expect(await chooseOrigin(tailscale, both, answers)).toBeUndefined();
    expect(asked).toEqual([tailscale]);
  });

  it('goes home from an http Tailscale address when home answers', async () => {
    const plain = 'http://100.64.0.7:4848';
    const { answers } = network(lan, plain);
    expect(await chooseOrigin(plain, { lan, tailscale: plain }, answers)).toBe(lan);
  });

  it('leaves any other address alone', async () => {
    const { asked, answers } = network(tailscale);
    expect(await chooseOrigin('http://localhost:5173', both, answers)).toBeUndefined();
    expect(asked).toEqual([]);
  });
});

describe('asking the health check', () => {
  const answering = (response: Response | Error) =>
    vi.fn<typeof fetch>(() =>
      response instanceof Error ? Promise.reject(response) : Promise.resolve(response),
    );

  it('is true only for an ArrHub that says ok', async () => {
    const fetch = answering(Response.json({ status: 'ok' }));
    expect(await healthAnswers(tailscale, fetch)).toBe(true);
    expect((fetch.mock.calls[0]?.[0] as URL).href).toBe(`${tailscale}/api/health`);
    expect(fetch.mock.calls[0]?.[1]).toMatchObject({ cache: 'no-store', credentials: 'omit' });
    expect(await healthAnswers(tailscale, answering(Response.json({ hi: 1 })))).toBe(false);
    expect(await healthAnswers(tailscale, answering(new Response('', { status: 502 })))).toBe(
      false,
    );
    expect(await healthAnswers(tailscale, answering(new TypeError('Failed to fetch')))).toBe(false);
  });
});
