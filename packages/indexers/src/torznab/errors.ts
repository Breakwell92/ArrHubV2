import { PluginError } from '@arrhub/contracts';
import type { XmlElement } from '@rgrove/parse-xml';

/**
 * What an `<error code description>` document means, or undefined for any other document. The
 * description only helps to choose: it can repeat the key, so the message never has it.
 */
export function documentError(
  root: XmlElement,
  { hasApiKey, retryAfterSeconds }: { hasApiKey: boolean; retryAfterSeconds?: number | undefined },
): PluginError | undefined {
  if (root.name !== 'error') return undefined;
  const { code = '', description = '' } = root.attributes;
  const number = /^\d{1,5}$/.test(code) ? Number(code) : 0;
  const suffix = `(error ${String(number)})`;
  if (number >= 100 && number <= 199) {
    return new PluginError('auth', `the indexer refused the API key ${suffix}`);
  }
  // From Sonarr's NewznabRssParser.cs (GPL-3.0).
  if (!hasApiKey && /^missing parameter$|api ?key/i.test(description)) {
    return new PluginError('auth', `the indexer needs an API key ${suffix}`);
  }
  // Newznab's 500 is a used-up limit, but Prowlarr's is a server error. Only the text tells.
  if (number === 429 || number === 501 || /limit reached|too many requests/i.test(description)) {
    return new PluginError(
      'rate_limited',
      `the indexer's request limit is used up ${suffix}`,
      retryAfterSeconds === undefined ? {} : { retryAfterSeconds },
    );
  }
  if (number === 300 || number === 410) {
    return new PluginError('not_found', `the indexer has no such thing ${suffix}`);
  }
  // 900 is Newznab's "unknown error", which Jackett uses for a site that is down. 910 is "API
  // disabled".
  if (number === 500 || number === 900 || number === 910) {
    return new PluginError('unreachable', `the indexer is having trouble ${suffix}`);
  }
  return new PluginError('bad_response', `the indexer rejected the request ${suffix}`);
}
