import { createRequire } from 'node:module';
import { defineFeature } from '../../app/feature.js';

const openapi = createRequire(import.meta.url)('@arrhub/contracts/openapi.json') as object;

export default defineFeature(({ app }) => {
  app.get('/api/openapi.json', () => openapi);
});
