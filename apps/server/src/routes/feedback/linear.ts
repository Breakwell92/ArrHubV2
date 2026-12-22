import type { FeedbackKind, FeedbackProject, FeedbackTicket } from '@arrhub/contracts';
import { FeedbackTicketSchema } from '@arrhub/contracts';
import { z } from 'zod';

export type Fetch = typeof fetch;

const endpoint = 'https://api.linear.app/graphql';
const timeoutMs = 15_000;

/** Marks a ticket as sent from the app. The agent that works these tickets looks for it. */
export const reportLabel = 'In-app report';
const kindLabels: Record<FeedbackKind, string> = { bug: 'Bug', feature: 'Feature' };

/** The message is for the user. */
export class LinearError extends Error {}

const AnswerSchema = z.object({
  data: z.unknown().optional(),
  errors: z
    .array(
      z.object({
        message: z.string(),
        extensions: z
          .object({
            code: z.string().optional(),
            type: z.string().optional(),
            userPresentableMessage: z.string().optional(),
          })
          .optional(),
      }),
    )
    .optional(),
});

const refusedKey = 'Linear refused the API key. Make a new one in Linear and save it here.';

const call = async <T extends z.ZodType>(
  apiKey: string,
  query: string,
  variables: Record<string, unknown>,
  data: T,
  fetcher: Fetch,
): Promise<z.output<T>> => {
  let response: Response;
  try {
    response = await fetcher(endpoint, {
      method: 'POST',
      // A personal key goes in as it is, without "Bearer".
      headers: { 'Content-Type': 'application/json', Authorization: apiKey },
      body: JSON.stringify({ query, variables }),
      // A redirect would carry the key to wherever it points.
      redirect: 'error',
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch {
    // The reason can quote the headers, and so the key.
    throw new LinearError("Linear didn't answer. Check the server's internet connection.");
  }
  if (response.status === 401) throw new LinearError(refusedKey);
  // Linear explains a refusal in the body, whatever the status.
  const answer = AnswerSchema.safeParse(await response.json().catch(() => undefined));
  const [error] = (answer.success && answer.data.errors) || [];
  if (error) {
    const { code, type, userPresentableMessage } = error.extensions ?? {};
    if (code === 'AUTHENTICATION_ERROR' || type === 'authentication error') {
      throw new LinearError(refusedKey);
    }
    throw new LinearError(`Linear said: ${userPresentableMessage ?? error.message}`);
  }
  if (!response.ok) throw new LinearError(`Linear answered ${String(response.status)}`);
  const parsed = data.safeParse(answer.data?.data);
  if (!parsed.success) throw new LinearError('Linear gave an answer ArrHub does not understand');
  return parsed.data;
};

export const queries = {
  projects: `query { projects(first: 250) { nodes { id name } } }`,
  target: `query ($projectId: String!, $labels: [String!]!) {
    project(id: $projectId) { teams(first: 1) { nodes { id } } }
    issueLabels(first: 100, filter: { name: { in: $labels } }) { nodes { id name team { id } } }
  }`,
  createLabel: `mutation ($input: IssueLabelCreateInput!) {
    issueLabelCreate(input: $input) { issueLabel { id } }
  }`,
  createIssue: `mutation ($input: IssueCreateInput!) {
    issueCreate(input: $input) { success issue { identifier url } }
  }`,
};

export const listProjects = async (apiKey: string, fetcher: Fetch): Promise<FeedbackProject[]> => {
  const { projects } = await call(
    apiKey,
    queries.projects,
    {},
    z.object({
      projects: z.object({ nodes: z.array(z.object({ id: z.string(), name: z.string() })) }),
    }),
    fetcher,
  );
  return projects.nodes.sort((left, right) => left.name.localeCompare(right.name));
};

const TargetSchema = z.object({
  project: z.object({ teams: z.object({ nodes: z.array(z.object({ id: z.string() })) }) }),
  issueLabels: z.object({
    nodes: z.array(
      z.object({
        id: z.string(),
        name: z.string(),
        team: z.object({ id: z.string() }).nullish(),
      }),
    ),
  }),
});

export interface NewTicket {
  kind: FeedbackKind;
  title: string;
  description: string;
}

/**
 * Files a ticket in the project, labelled with its kind and as a report from the app. The team is
 * the project's own. A missing kind label is left off, but the report label is made, as the agent
 * would never see a ticket without it.
 */
export const createTicket = async (
  { apiKey, projectId }: { apiKey: string; projectId: string },
  { kind, title, description }: NewTicket,
  fetcher: Fetch,
): Promise<FeedbackTicket> => {
  const wanted = kindLabels[kind];
  const { project, issueLabels } = await call(
    apiKey,
    queries.target,
    { projectId, labels: [wanted, reportLabel] },
    TargetSchema,
    fetcher,
  );
  const teamId = project.teams.nodes[0]?.id;
  if (teamId === undefined) throw new LinearError('That Linear project has no team');
  // A label belongs to one team, or to the whole workspace.
  const labelId = (name: string) =>
    issueLabels.nodes.find((label) => label.name === name && (label.team?.id ?? teamId) === teamId)
      ?.id;

  let report = labelId(reportLabel);
  if (report === undefined) {
    const made = await call(
      apiKey,
      queries.createLabel,
      { input: { name: reportLabel, teamId } },
      z.object({ issueLabelCreate: z.object({ issueLabel: z.object({ id: z.string() }) }) }),
      fetcher,
    );
    report = made.issueLabelCreate.issueLabel.id;
  }
  const kindId = labelId(wanted);
  const { issueCreate } = await call(
    apiKey,
    queries.createIssue,
    {
      input: {
        teamId,
        projectId,
        title,
        description,
        labelIds: [report, ...(kindId === undefined ? [] : [kindId])],
      },
    },
    z.object({ issueCreate: z.object({ issue: FeedbackTicketSchema.nullish() }) }),
    fetcher,
  );
  if (!issueCreate.issue) throw new LinearError('Linear did not make the ticket');
  return issueCreate.issue;
};
