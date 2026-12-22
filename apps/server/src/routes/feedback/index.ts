import { FeedbackConfigSchema, FeedbackProjectSchema, feedbackRoutes } from '@arrhub/contracts';
import type {
  FeedbackConfig,
  FeedbackTestResult,
  MemberId,
  SendFeedback,
  UpdateFeedbackConfig,
} from '@arrhub/contracts';
import { z } from 'zod';
import { defineFeature } from '../../app/feature.js';
import type { Feature } from '../../app/feature.js';
import { fail } from '../../app/problem.js';
import { roleHere } from '../../auth/auth.js';
import { readVersion } from '../system/version.js';
import { createTicket, LinearError, listProjects } from './linear.js';
import type { Fetch } from './linear.js';

// Backups seal the key in it: see `secretSettings` in src/backup/secrets.ts.
export const feedbackSettingsKey = 'feedback';

const StoredSchema = z.object({
  apiKey: z.string().min(1).optional(),
  project: FeedbackProjectSchema.optional(),
});
type Stored = z.infer<typeof StoredSchema>;

const dayMs = 24 * 60 * 60_000;
/** So one member can't fill Linear, which only takes so many tickets. */
const memberDailyLimit = 10;

export interface FeedbackOptions {
  /** For tests: how Linear is reached. */
  fetch?: Fetch;
  version?: string;
}

const apply = (stored: Stored, { apiKey, project }: UpdateFeedbackConfig): Stored => {
  const nextKey = apiKey === null ? undefined : (apiKey?.trim() ?? stored.apiKey);
  const nextProject = project === null ? undefined : (project ?? stored.project);
  return {
    ...(nextKey && { apiKey: nextKey }),
    ...(nextProject && { project: nextProject }),
  };
};

const publicConfig = ({ apiKey, project }: Stored): FeedbackConfig =>
  FeedbackConfigSchema.parse({ hasApiKey: apiKey !== undefined, ...(project && { project }) });

/** One line of plain text, so a value from the browser can't add Markdown of its own. */
const code = (value: string) => `\`${value.replace(/[`\r\n]/g, ' ')}\``;

/**
 * The ticket's text: the user's words, then where they were. Nothing about titles is added, as an
 * AI reads these tickets and TMDB data must not reach one.
 */
export const describe = (
  { details, page, browser }: SendFeedback,
  version: string,
  fromMember = false,
): string =>
  [
    details || '_No details given._',
    '---',
    [
      'Sent from ArrHub.',
      `- Version: ${code(version)}`,
      // Not who, as names stay on the server.
      ...(fromMember ? ['- From: a member, not the admin'] : []),
      ...(page ? [`- Page: ${code(page)}`] : []),
      ...(browser ? [`- Browser: ${code(browser)}`] : []),
    ].join('\n'),
  ].join('\n\n');

/** Bug reports and feature requests, filed as Linear tickets. The Linear key stays on the server. */
export const createFeedbackFeature = ({
  fetch: fetcher = fetch,
  version = readVersion(),
}: FeedbackOptions = {}): Feature =>
  defineFeature(({ route, database, log }) => {
    const read = (): Stored => database.settings.get(feedbackSettingsKey, StoredSchema) ?? {};

    const sentByMember = new Map<MemberId, number[]>();
    const countForMember = (memberId: MemberId) => {
      const now = Date.now();
      const today = (sentByMember.get(memberId) ?? []).filter((at) => now - at < dayMs);
      if (today.length >= memberDailyLimit) {
        fail(429, `You have sent ${String(memberDailyLimit)} today. Send more tomorrow`);
      }
      sentByMember.set(memberId, [...today, now]);
    };

    route(feedbackRoutes.getConfig).handle(() => publicConfig(read()));

    route(feedbackRoutes.updateConfig).handle(({ body }) => {
      const next = apply(read(), body);
      database.settings.set(feedbackSettingsKey, next);
      return publicConfig(next);
    });

    route(feedbackRoutes.test).handle(async ({ body }): Promise<FeedbackTestResult> => {
      const { apiKey } = apply(read(), body);
      if (apiKey === undefined) {
        return { ok: false, message: 'Give a Linear API key.', projects: [] };
      }
      try {
        const projects = await listProjects(apiKey, fetcher);
        const count = projects.length;
        return count === 0
          ? { ok: false, message: 'The key works, but it can see no projects.', projects }
          : {
              ok: true,
              message: `Linear has ${String(count)} ${count === 1 ? 'project' : 'projects'}.`,
              projects,
            };
      } catch (error) {
        if (!(error instanceof LinearError)) throw error;
        return { ok: false, message: error.message, projects: [] };
      }
    });

    route(feedbackRoutes.send).handle(async ({ body }, request) => {
      const member =
        roleHere(request) === 'admin' || request.caller?.kind !== 'device'
          ? undefined
          : request.caller.member;
      const { apiKey, project } = read();
      if (apiKey === undefined || project === undefined) {
        return fail(
          409,
          member
            ? 'Feedback is not set up on this server yet. Tell whoever runs it.'
            : 'Linear is not set up yet. Do that in Settings, Feedback.',
        );
      }
      if (member) countForMember(member.id);
      try {
        const ticket = await createTicket(
          { apiKey, projectId: project.id },
          {
            kind: body.kind,
            title: body.title,
            description: describe(body, version, member !== undefined),
          },
          fetcher,
        );
        log.info({ ticket: ticket.identifier }, 'Filed a report in Linear');
        return member ? { identifier: ticket.identifier } : ticket;
      } catch (error) {
        if (!(error instanceof LinearError)) throw error;
        log.warn({ reason: error.message }, 'A report could not be filed in Linear');
        return fail(502, member ? 'It could not be filed. Try again later' : error.message);
      }
    });
  });

export default createFeedbackFeature();
