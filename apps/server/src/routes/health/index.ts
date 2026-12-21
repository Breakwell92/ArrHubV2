import { allowedOrigin } from '@arrhub/access';
import { systemRoutes } from '@arrhub/contracts';
import { defineFeature } from '../../app/feature.js';
import { readSettings } from '../settings/general.js';

export default defineFeature(({ route, database }) => {
  route(systemRoutes.health).handle((_, request, reply) => {
    // A page from the server's other address may ask whether this one answers.
    const origin = allowedOrigin(request.headers.origin, readSettings(database).addresses);
    if (origin !== undefined) reply.header('Access-Control-Allow-Origin', origin);
    reply.header('Vary', 'Origin');
    return { status: 'ok' };
  });
});
