import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { channels } from './ipc.js';

describe('channels', () => {
  it('match the copy in preload.cts', () => {
    const preload = readFileSync(join(import.meta.dirname, 'preload.cts'), 'utf8');
    const copy = /const channels = \{([^}]*)\}/.exec(preload)?.[1] ?? '';
    const listed = Object.fromEntries(
      [...copy.matchAll(/(\w+): '([^']+)'/g)].map((match): [string, string] => [
        match[1] ?? '',
        match[2] ?? '',
      ]),
    );
    expect(listed).toEqual(channels);
  });

  it('are each exposed by the preload', () => {
    const preload = readFileSync(join(import.meta.dirname, 'preload.cts'), 'utf8');
    for (const key of Object.keys(channels)) expect(preload).toContain(`channels.${key}`);
  });
});
