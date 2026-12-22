import { z } from 'zod';
import {
  NonEmptyStringSchema,
  QualityProfileIdSchema,
  QualityProfileSchema,
  QualitySchema,
} from '../domain/index.js';
import { listQuery, pageOf } from './common.js';
import { defineRoute } from './route.js';

/**
 * The rules between fields, such as a size limit only for an allowed quality, are in
 * `QualityProfileSchema`. The server checks the finished profile against it before saving.
 */
export const CreateQualityProfileSchema = z
  .strictObject(QualityProfileSchema.shape)
  .omit({ id: true, createdAt: true, updatedAt: true });

export const UpdateQualityProfileSchema = CreateQualityProfileSchema.extend({
  mediaType: CreateQualityProfileSchema.shape.mediaType.unwrap().nullable(),
  preferredQualities: CreateQualityProfileSchema.shape.preferredQualities.nullable(),
  upgradeUntilQuality: NonEmptyStringSchema.nullable(),
}).partial();

const params = z.strictObject({ qualityProfileId: QualityProfileIdSchema });

export const qualityRoutes = {
  listQualities: defineRoute({
    method: 'GET',
    path: '/api/quality/qualities',
    summary: 'List every quality a profile can allow',
    auth: 'device',
    query: listQuery(['order'], 'order', {}),
    responses: { 200: pageOf(QualitySchema) },
  }),
  listProfiles: defineRoute({
    method: 'GET',
    path: '/api/quality/profiles',
    summary: 'List quality profiles with their size limits',
    auth: 'device',
    access: 'member',
    query: listQuery(['name'], 'name', {}),
    responses: { 200: pageOf(QualityProfileSchema) },
  }),
  createProfile: defineRoute({
    method: 'POST',
    path: '/api/quality/profiles',
    summary: 'Create a quality profile',
    auth: 'device',
    body: CreateQualityProfileSchema,
    responses: { 201: QualityProfileSchema },
  }),
  updateProfile: defineRoute({
    method: 'PATCH',
    path: '/api/quality/profiles/:qualityProfileId',
    summary: 'Change a quality profile or its size limits',
    auth: 'device',
    params,
    body: UpdateQualityProfileSchema,
    responses: { 200: QualityProfileSchema },
    errors: [404],
  }),
  removeProfile: defineRoute({
    method: 'DELETE',
    path: '/api/quality/profiles/:qualityProfileId',
    summary: 'Delete a quality profile that no title uses',
    auth: 'device',
    params,
    responses: { 204: null },
    errors: [404, 409],
  }),
};
