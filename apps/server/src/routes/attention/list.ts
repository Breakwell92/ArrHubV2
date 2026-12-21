import { AttentionList } from '@arrhub/search';
import type { FeatureContext } from '../../app/feature.js';

const fallbacks = new WeakMap<object, AttentionList>();

/**
 * Needs attention for features that raise items, such as the VPN check and the post-download
 * check. It is the attention feature's list, read per call. A server without that feature, as in
 * some tests, gets a list over the same table that de-duplicates and announces the same way.
 */
export const attentionListOf =
  ({ app, database, events }: Pick<FeatureContext, 'app' | 'database' | 'events'>) =>
  (): AttentionList => {
    if (app.hasDecorator('attention')) return app.attention.list;
    let list = fallbacks.get(database);
    if (!list) {
      list = new AttentionList({
        store: database.attention,
        events,
        titleName: (titleId) => database.titles.get(titleId)?.title,
      });
      fallbacks.set(database, list);
    }
    return list;
  };
