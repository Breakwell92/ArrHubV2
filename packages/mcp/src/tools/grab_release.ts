import { ReleaseIdSchema, ShortlistIdSchema } from '@arrhub/contracts';
import type { GrabSummary, Problem } from '@arrhub/contracts';
import { z } from 'zod';
import { mcpGrabCap } from '../guards/grab-cap.js';
import type { GrabCap } from '../guards/grab-cap.js';
import {
  confidentEnough,
  describeLanguage,
  findRelease,
  languageRefusal,
} from '../guards/language.js';
import type { ReleaseInSearch } from '../guards/language.js';
import { isVpnRefusal, refusal } from '../guards/refusal.js';
import { confirm } from '../registry/confirm.js';
import { defineTool, errorReply, jsonReply } from '../registry/tool.js';
import type { Tool } from '../registry/tool.js';
import { gigabytes } from './explain_release.js';

/*
 * TMDB: the release is named by its release name, with its quality, size and seeders from the
 * indexer, the indexer's name and the language verdict. The title is its ArrHub id only. Neither
 * the answer nor the confirmation names the title.
 *
 * Secrets: the grab goes through the API's grab route, which takes ids and keeps the torrent's
 * address to itself. The answer is the grab's id and status, never its info hash, the indexer's
 * links or keys, or anything of qBittorrent's. Refusals have links, keys and paths taken out.
 *
 * Guard rails, in order: the language gate (see guards/language.ts), the daily cap (see
 * guards/grab-cap.ts), the person's confirmation unless "grab when confident" allows a grab
 * without it, and then the grab route's own VPN check.
 */

const describeRelease = (
  { release, entry, verdict }: ReleaseInSearch,
  indexer: string | undefined,
): string => {
  const facts = [
    entry?.qualityName,
    `${String(gigabytes(release.sizeBytes))} GB`,
    release.seeders !== undefined && `${String(release.seeders)} seeders`,
    indexer !== undefined && `from ${indexer}`,
  ].filter((fact): fact is string => typeof fact === 'string');
  const match =
    release.languageMatch === 'no_match'
      ? ' It may not match the language preference.'
      : release.languageMatch === 'fallback'
        ? ' It is only a fallback for the language preference.'
        : '';
  return `${release.releaseName} (${facts.join(', ')}). Language: ${describeLanguage(verdict)}.${match}`;
};

const grabRefusal = (problem: Problem): string | undefined => {
  if (isVpnRefusal(problem)) return 'Not grabbed: the VPN check failed.';
  switch (problem.status) {
    case 404:
      return 'Not grabbed: the search or release is gone. Search again.';
    case 409:
      return 'Not grabbed.';
    case 502:
      return 'Not grabbed: the indexer or the download client did not answer.';
    default:
      return undefined;
  }
};

const capReached = (cap: number) =>
  cap === 0
    ? errorReply('Not grabbed: grabs through MCP are off (the daily cap is 0 in Settings).')
    : errorReply(
        `Not grabbed: the daily cap of ${String(cap)} MCP grabs is reached. It starts again ` +
          'tomorrow, or the user can raise it in Settings.',
      );

interface GrabAnswer {
  grabbed: true;
  grabId: GrabSummary['id'];
  releaseId: GrabSummary['releaseId'];
  titleId: GrabSummary['titleId'];
  name: string;
  status: GrabSummary['status'];
  asked: boolean;
  grabsLeftToday: number;
}

/** The tool, with the count it keeps. Tests give their own. */
export const createGrabRelease = (cap: GrabCap = mcpGrabCap): Tool =>
  defineTool({
    name: 'grab_release',
    title: 'Grab a release',
    description:
      'Sends one release of a search to the download client, by the searchId and release id ' +
      'that search_releases gave. Asks the user to confirm first, unless "grab when confident" ' +
      'is on and the release fully matches. Refuses a release of the wrong language, and stops at ' +
      'the daily cap on MCP grabs.',
    input: z.object({
      searchId: ShortlistIdSchema.describe('The search the release came from'),
      releaseId: ReleaseIdSchema,
    }),
    sources: ['release-names', 'indexers', 'arrhub'],
    annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
    run: async ({ searchId, releaseId }, { api, mcp }) => {
      const signal = mcp.mcpReq.signal;
      let search;
      try {
        search = await api.search.get({ params: { searchId }, signal });
      } catch (error) {
        const reply = refusal(error, ({ status }) =>
          status === 404 ? 'No such search. It may have expired, so search again.' : undefined,
        );
        if (reply) return reply;
        throw error;
      }
      const found = findRelease(search, releaseId);
      if (!found) return errorReply('That release is not in that search. Search again.');

      const [language, ai, settings] = await Promise.all([
        api.language.getSettings({ signal }),
        api.ai.getSettings({ signal }),
        api.ai.getMcp({ signal }),
      ]);
      const threshold = language.confidenceThreshold;
      const refused = languageRefusal(found, threshold);
      if (refused !== undefined) return errorReply(refused);
      const limit = settings.dailyGrabCap;
      if (cap.left(limit) === 0) return capReached(limit);

      const confident = confidentEnough(found, threshold, ai.autoGrab);
      if (!confident) {
        const indexer = search.indexers.find(
          ({ indexerId }) => indexerId === found.release.indexerId,
        );
        const left = cap.left(limit);
        const confirmed = confirm(
          mcp,
          `Grab this release? ${describeRelease(found, indexer?.name)} ` +
            `${String(left)} of ${String(limit)} MCP grabs are left today.`,
        );
        if (confirmed !== true) return confirmed;
      }

      // Taken again after the person answered: other grabs may have used the cap meanwhile.
      const giveBack = cap.take(limit);
      if (!giveBack) return capReached(limit);
      let grab: GrabSummary;
      try {
        grab = await api.search.grab({ body: { searchId, releaseId }, signal });
      } catch (error) {
        giveBack();
        const reply = refusal(error, grabRefusal, { detail: true });
        if (reply) return reply;
        throw error;
      }
      const answer: GrabAnswer = {
        grabbed: true,
        grabId: grab.id,
        releaseId: grab.releaseId,
        titleId: grab.titleId,
        name: found.release.releaseName,
        status: grab.status,
        asked: !confident,
        grabsLeftToday: cap.left(limit),
      };
      return jsonReply(answer);
    },
  });

export default createGrabRelease();
