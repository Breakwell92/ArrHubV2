import { z } from 'zod';
import {
  IndexerHealthSchema,
  IndexerIdSchema,
  IndexerSchema,
  NonEmptyStringSchema,
} from '../domain/index.js';
import { CheckResultSchema, listQuery, pageOf, SecretSchema } from './common.js';
import { defineRoute } from './route.js';

export const IndexerEntrySchema = IndexerSchema.extend({
  health: IndexerHealthSchema.omit({ indexerId: true }),
});
export type IndexerEntry = z.infer<typeof IndexerEntrySchema>;

/** A bundled indexer that can be added without a Torznab address. */
export const IndexerDefinitionSchema = IndexerSchema.pick({ name: true, baseUrl: true }).extend({
  id: NonEmptyStringSchema,
});
export type IndexerDefinition = z.infer<typeof IndexerDefinitionSchema>;

export const CreateIndexerSchema = IndexerSchema.omit({
  id: true,
  hasApiKey: true,
  createdAt: true,
  updatedAt: true,
}).extend({ apiKey: SecretSchema.optional() });

export const UpdateIndexerSchema = CreateIndexerSchema.omit({ kind: true, definitionId: true })
  .extend({ apiKey: SecretSchema.nullable() })
  .partial();

const params = z.strictObject({ indexerId: IndexerIdSchema });

export const indexerRoutes = {
  list: defineRoute({
    method: 'GET',
    path: '/api/indexers',
    summary: 'List indexers with their health',
    auth: 'device',
    query: listQuery(['priority', 'name'], 'priority', {}),
    responses: { 200: pageOf(IndexerEntrySchema) },
  }),
  definitions: defineRoute({
    method: 'GET',
    path: '/api/indexers/definitions',
    summary: 'List the bundled indexers',
    auth: 'device',
    query: listQuery(['name'], 'name', {}),
    responses: { 200: pageOf(IndexerDefinitionSchema) },
  }),
  create: defineRoute({
    method: 'POST',
    path: '/api/indexers',
    summary: 'Add an indexer',
    auth: 'device',
    body: CreateIndexerSchema,
    responses: { 201: IndexerEntrySchema },
  }),
  update: defineRoute({
    method: 'PATCH',
    path: '/api/indexers/:indexerId',
    summary: 'Change an indexer',
    auth: 'device',
    params,
    body: UpdateIndexerSchema,
    responses: { 200: IndexerEntrySchema },
    errors: [404],
  }),
  remove: defineRoute({
    method: 'DELETE',
    path: '/api/indexers/:indexerId',
    summary: 'Delete an indexer',
    auth: 'device',
    params,
    responses: { 204: null },
    errors: [404],
  }),
  testNew: defineRoute({
    method: 'POST',
    path: '/api/indexers/test',
    summary: 'Test an indexer before adding it',
    auth: 'device',
    body: CreateIndexerSchema,
    responses: { 200: CheckResultSchema },
  }),
  test: defineRoute({
    method: 'POST',
    path: '/api/indexers/:indexerId/test',
    summary: 'Test a saved indexer with these changes, without saving them',
    auth: 'device',
    params,
    body: UpdateIndexerSchema,
    responses: { 200: CheckResultSchema },
    errors: [404],
  }),
};
