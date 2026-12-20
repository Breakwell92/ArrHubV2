import { systemRoutes } from '@arrhub/contracts';
import { defineFeature } from '../../app/feature.js';

export default defineFeature(({ route }) => {
  route(systemRoutes.health).handle(() => ({ status: 'ok' }));
});
