import type { Router } from 'vue-router';

/**
 * The path of the screen before this one, without its query, which can hold a title's name.
 * Undefined when this is the first screen, and for the settings page that sends people here.
 */
export const cameFrom = (router: Router): string | undefined => {
  const { back } = router.options.history.state;
  if (typeof back !== 'string') return undefined;
  const path = back.replace(/[?#].*$/, '');
  return /^\/\S{0,299}$/.test(path) && path !== '/settings/feedback' ? path : undefined;
};
