import { problemTypes, titleRequestRoutes } from '@arrhub/contracts';
import type {
  LibraryTitleDetail,
  MemberId,
  TitleDetails,
  TitleId,
  TitleRequest,
} from '@arrhub/contracts';
import type { FastifyRequest, LightMyRequestResponse } from 'fastify';
import { defineFeature } from '../../app/feature.js';
import { fail } from '../../app/problem.js';
import { roleHere } from '../../auth/auth.js';
import { signInHeaders } from '../../auth/cookie.js';

/** One person can't bury an admin in requests. */
const maxWaiting = 25;

type Identity = Pick<TitleRequest, 'mediaType' | 'externalIds'>;

const isSameTitle = (a: Identity, b: Identity) =>
  a.mediaType === b.mediaType &&
  Object.entries(b.externalIds).some(
    ([source, id]) => a.externalIds[source as keyof typeof a.externalIds] === id,
  );

/** Passes on why one of the server's own routes refused. */
const passOn = (response: LightMyRequestResponse): never => {
  const { title, detail } = response.json<{ title?: string; detail?: string }>();
  return fail(response.statusCode, detail ?? title ?? 'It failed');
};

/** Members ask for titles, and an admin says yes or no. A yes adds the title and searches for it. */
export default defineFeature(({ route, app, auth, database, events }) => {
  const { titleRequests, titles } = database;

  // The names may be TMDB's, which never reach a model.
  const forPeopleOnly = (request: FastifyRequest) => {
    if (auth.isInternal(request)) fail(403, 'This is for people only, never for a model');
  };
  const memberIdOf = ({ caller }: FastifyRequest): MemberId | undefined =>
    caller?.kind === 'device' ? caller.member.id : undefined;
  const isAdmin = (request: FastifyRequest) => roleHere(request) === 'admin';
  const changed = (request: TitleRequest) => {
    events.publish({
      type: 'request_changed',
      requestId: request.id,
      status: request.status,
    });
    return request;
  };

  route(titleRequestRoutes.list).handle((_input, request) => {
    forPeopleOnly(request);
    if (isAdmin(request)) return { items: titleRequests.list() };
    const memberId = memberIdOf(request);
    return { items: memberId === undefined ? [] : titleRequests.list({ memberId }) };
  });

  route(titleRequestRoutes.create).handle(async ({ body }, request) => {
    forPeopleOnly(request);
    const memberId = memberIdOf(request) ?? fail(403, 'Sign in as someone to ask for a title');
    const { provider, mediaType, id } = body;
    const response = await app.inject({
      method: 'GET',
      url: `/api/discover/details/${provider}/${mediaType}/${id}`,
      headers: signInHeaders(request),
    });
    if (response.statusCode !== 200) return passOn(response);
    const { item } = response.json<TitleDetails>();
    if (item.library) {
      return fail(409, `${item.title} is already in the library`, problemTypes.alreadyInLibrary);
    }
    // Nothing waits between this look and the new row, so the limit holds.
    const waiting = titleRequests.list({ memberId }).filter(({ status }) => status === 'waiting');
    const same = waiting.find((one) => isSameTitle(one, item));
    if (same) return same;
    if (waiting.length >= maxWaiting) {
      return fail(429, 'You have asked for a lot already. Wait for some answers first');
    }
    return changed(titleRequests.create(memberId, item) ?? fail(404, 'No such request'));
  });

  route(titleRequestRoutes.remove).handle(({ params: { requestId } }, request) => {
    const found = titleRequests.get(requestId);
    // Someone else's is as good as absent.
    if (!found || (!isAdmin(request) && found.member.id !== memberIdOf(request))) {
      return fail(404, 'No such request');
    }
    titleRequests.delete(requestId);
    changed(found);
  });

  const waitingOne = (requestId: TitleRequest['id']) => {
    const found = titleRequests.get(requestId) ?? fail(404, 'No such request');
    if (found.status !== 'waiting') fail(409, `This was ${found.status} already`);
    return found;
  };

  route(titleRequestRoutes.approve).handle(async ({ params: { requestId } }, request) => {
    forPeopleOnly(request);
    const { mediaType, externalIds } = waitingOne(requestId);
    const ownedId = (): TitleId | undefined =>
      titles.list().find((title) => isSameTitle(title, { mediaType, externalIds }))?.id;
    let titleId = ownedId();
    if (titleId === undefined) {
      // The same route the app adds with, as the same caller.
      const response = await app.inject({
        method: 'POST',
        url: '/api/library',
        headers: signInHeaders(request),
        payload: { mediaType, externalIds, monitored: true, searchNow: true },
      });
      if (response.statusCode === 201) titleId = response.json<LibraryTitleDetail>().id;
      else titleId = ownedId() ?? passOn(response);
    }
    // One yes answers everyone who asked for it.
    for (const other of titleRequests.list()) {
      if (other.id === requestId || other.status !== 'waiting') continue;
      if (!isSameTitle(other, { mediaType, externalIds })) continue;
      const answered = titleRequests.decide(other.id, 'approved', titleId);
      if (answered) changed(answered);
    }
    return changed(
      titleRequests.decide(requestId, 'approved', titleId) ??
        fail(409, 'This request has its answer already'),
    );
  });

  route(titleRequestRoutes.decline).handle(({ params: { requestId } }, request) => {
    forPeopleOnly(request);
    waitingOne(requestId);
    return changed(
      titleRequests.decide(requestId, 'declined') ??
        fail(409, 'This request has its answer already'),
    );
  });
});
