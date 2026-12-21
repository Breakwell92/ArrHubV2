import type {
  FeedbackConfig,
  FeedbackTestResult,
  FeedbackTicket,
  RouteInput,
  Routes,
} from '@arrhub/contracts';
import { fail } from './problem.js';

type Input<Name extends keyof Routes['feedback']> = RouteInput<Routes['feedback'][Name]>;

const projects = [
  { id: 'mock-project-arrhub', name: 'ArrHub V2' },
  { id: 'mock-project-other', name: 'Something else' },
];

/** Feedback settings kept in memory. Each report gets the next ticket number. */
export const createMockFeedback = () => {
  let config: FeedbackConfig = { hasApiKey: false };
  let tickets = 0;
  const apply = ({ apiKey, project }: Input<'updateConfig'>['body']): FeedbackConfig => {
    const next = project === null ? undefined : (project ?? config.project);
    return {
      hasApiKey: apiKey === undefined ? config.hasApiKey : apiKey !== null,
      ...(next && { project: next }),
    };
  };
  return {
    getConfig: (): FeedbackConfig => config,
    updateConfig: ({ body }: Input<'updateConfig'>): FeedbackConfig => {
      config = apply(body);
      return config;
    },
    test: ({ body }: Input<'test'>): FeedbackTestResult =>
      apply(body).hasApiKey
        ? { ok: true, message: 'Linear has 2 projects.', projects }
        : { ok: false, message: 'Give a Linear API key.', projects: [] },
    send: (): FeedbackTicket => {
      if (!config.hasApiKey || !config.project) fail(409, 'Linear is not set up yet');
      tickets += 1;
      const identifier = `MOCK-${String(tickets)}`;
      return { identifier, url: `https://linear.app/mock/issue/${identifier}` };
    },
  };
};
