import { describe, expect, it } from 'vitest';
import { AttentionItemSchema, AttentionKindSchema } from './attention.js';

const uuid = '123e4567-e89b-12d3-a456-426614174000';
const now = '2026-01-02T03:04:05Z';

const offer = {
  releaseId: uuid,
  score: 90,
  reasons: ['close match'],
  meetsRequirements: false,
};

const item = {
  id: uuid,
  titleId: uuid,
  kind: 'low_confidence',
  message: 'Language confidence too low',
  confidence: 0.4,
  offers: [],
  resolved: false,
  createdAt: now,
  updatedAt: now,
};

describe('AttentionKindSchema', () => {
  it('accepts all kinds', () => {
    for (const value of [
      'low_confidence',
      'failed_check',
      'ai_unreachable',
      'nothing_meets_requirements',
    ] as const) {
      expect(AttentionKindSchema.safeParse(value).success).toBe(true);
    }
  });
  it('rejects other kinds', () => {
    expect(AttentionKindSchema.safeParse('duplicate').success).toBe(false);
  });
});

describe('AttentionItemSchema', () => {
  it('accepts a low-confidence item', () => {
    expect(AttentionItemSchema.safeParse(item).success).toBe(true);
  });
  it('rejects low_confidence without a confidence', () => {
    expect(AttentionItemSchema.safeParse({ ...item, confidence: undefined }).success).toBe(false);
  });
  it('rejects ai_unreachable without offers', () => {
    expect(
      AttentionItemSchema.safeParse({ ...item, kind: 'ai_unreachable', confidence: undefined })
        .success,
    ).toBe(false);
    expect(
      AttentionItemSchema.safeParse({
        ...item,
        kind: 'ai_unreachable',
        confidence: undefined,
        offers: [offer],
      }).success,
    ).toBe(true);
  });
  it('accepts at most two offers for nothing_meets_requirements', () => {
    const three = [
      offer,
      { ...offer, releaseId: '223e4567-e89b-12d3-a456-426614174000' },
      { ...offer, releaseId: '323e4567-e89b-12d3-a456-426614174000' },
    ];
    expect(
      AttentionItemSchema.safeParse({ ...item, kind: 'nothing_meets_requirements', offers: three })
        .success,
    ).toBe(false);
    expect(
      AttentionItemSchema.safeParse({
        ...item,
        kind: 'nothing_meets_requirements',
        offers: three.slice(0, 2),
      }).success,
    ).toBe(true);
  });
  it('accepts a branded shortlistId and rejects plain strings', () => {
    expect(AttentionItemSchema.safeParse({ ...item, shortlistId: uuid }).success).toBe(true);
    expect(AttentionItemSchema.safeParse({ ...item, shortlistId: 'not-a-uuid' }).success).toBe(
      false,
    );
  });
  it('needs a title unless it is about the server', () => {
    const untitled = { ...item, titleId: undefined };
    expect(AttentionItemSchema.safeParse(untitled).success).toBe(false);
    for (const kind of [
      'vpn_check_failed',
      'disk_space_low',
      'media_folder_missing',
      'hard_links_unavailable',
    ]) {
      expect(AttentionItemSchema.safeParse({ ...untitled, kind }).success).toBe(true);
    }
    const failing = { ...untitled, kind: 'indexer_failing' };
    expect(AttentionItemSchema.safeParse(failing).success).toBe(false);
    expect(AttentionItemSchema.safeParse({ ...failing, indexerId: uuid }).success).toBe(true);
  });
  it('rejects resolved items without resolvedAt and unresolved items with one', () => {
    expect(AttentionItemSchema.safeParse({ ...item, resolved: true }).success).toBe(false);
    expect(AttentionItemSchema.safeParse({ ...item, resolvedAt: now }).success).toBe(false);
    expect(
      AttentionItemSchema.safeParse({ ...item, resolved: true, resolvedAt: now }).success,
    ).toBe(true);
  });
});
