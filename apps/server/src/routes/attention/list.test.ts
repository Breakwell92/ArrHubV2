import { describe, expect, it } from 'vitest';
import { Registry } from '../../registry/registry.js';
import { createTestApp } from '../../testing/app.js';
import { createAttentionFeature } from './index.js';
import { attentionListOf } from './list.js';

describe('attentionListOf', () => {
  it("is the attention feature's list when the server has it", async () => {
    const { app, database } = await createTestApp({
      features: { attention: createAttentionFeature() },
    });
    try {
      const events = { publish: () => undefined, subscribe: () => () => undefined };
      const list = attentionListOf({ app, database, events } as never);
      expect(list()).toBe(app.attention.list);
    } finally {
      await app.close();
    }
  });

  it('is one list over the same table without it, which announces what it raises', async () => {
    const { app, database } = await createTestApp({ features: {} });
    try {
      const published: unknown[] = [];
      const events = { publish: (event: unknown) => published.push(event) };
      const registry = new Registry();
      const list = attentionListOf({ app, database, events, registry, log: app.log } as never);
      expect(list()).toBe(list());
      const item = list().raise({ kind: 'vpn_check_failed', message: 'wg0 is down', offers: [] });
      expect(database.attention.get(item.id)).toEqual(item);
      expect(published).toEqual([
        expect.objectContaining({ type: 'attention_added', openCount: 1 }),
      ]);
    } finally {
      await app.close();
    }
  });
});
