import type {
  LibraryTitleDetail,
  MetadataResult,
  RouteInput,
  Routes,
  TitleRequest,
} from '@arrhub/contracts';
import { fail } from './problem.js';
import type { MockState } from './seed.js';
import type { Simulation } from './simulation.js';

type Input<Name extends keyof Routes['requests']> = RouteInput<Routes['requests'][Name]>;

/** Members ask, and admins answer. Whoever isn't signed in is an admin, as on an open server. */
export const createMockRequests = (
  state: MockState,
  simulation: Simulation,
  look: (input: Input<'create'>['body']) => MetadataResult,
  add: (title: Pick<MetadataResult, 'mediaType' | 'externalIds'>) => LibraryTitleDetail,
) => {
  const me = () => state.members.find(({ id }) => id === state.signedInAs);
  const isAdmin = () => (me()?.role ?? 'admin') === 'admin';
  const waitingOne = (requestId: string) => {
    const found = state.requests.find(({ id }) => id === requestId) ?? fail(404, 'No such request');
    if (found.status !== 'waiting') fail(409, `This was ${found.status} already`);
    return found;
  };
  const changed = (request: TitleRequest) => {
    simulation.emit({
      type: 'request_changed',
      requestId: request.id,
      status: request.status,
    });
    return request;
  };
  return {
    list: () => ({
      items: isAdmin()
        ? state.requests
        : state.requests.filter(({ member }) => member.id === state.signedInAs),
    }),
    create: ({ body }: Input<'create'>): TitleRequest => {
      const member = me() ?? fail(403, 'Sign in as someone to ask for a title');
      const { mediaType, externalIds, title, year, posterUrl, library } = look(body);
      if (library) fail(409, `${title} is already in the library`);
      const request: TitleRequest = {
        id: simulation.newId('request') as TitleRequest['id'],
        member: { id: member.id, name: member.name },
        mediaType,
        externalIds,
        title,
        ...(year !== undefined && { year }),
        ...(posterUrl !== undefined && { posterUrl }),
        status: 'waiting',
        createdAt: simulation.now(),
      };
      state.requests.unshift(request);
      return changed(request);
    },
    remove: ({ params }: Input<'remove'>): undefined => {
      const found =
        state.requests.find(({ id }) => id === params.requestId) ?? fail(404, 'No such request');
      state.requests = state.requests.filter((request) => request !== found);
      changed(found);
    },
    approve: ({ params }: Input<'approve'>) => {
      const found = waitingOne(params.requestId);
      const { id: titleId } = add(found);
      return changed(
        Object.assign(found, {
          status: 'approved' as const,
          titleId,
          decidedAt: simulation.now(),
        }),
      );
    },
    decline: ({ params }: Input<'decline'>) =>
      changed(
        Object.assign(waitingOne(params.requestId), {
          status: 'declined' as const,
          decidedAt: simulation.now(),
        }),
      ),
  };
};
