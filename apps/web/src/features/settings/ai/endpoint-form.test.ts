import type { AiEndpointSettings } from '@arrhub/contracts';
import { describe, expect, it } from 'vitest';
import {
  dropsKey,
  endpointChanges,
  endpointProblems,
  timeoutProblem,
  toEndpointForm,
} from './endpoint-form';

const saved: AiEndpointSettings = {
  protocol: 'openai',
  baseUrl: 'http://127.0.0.1:11434/v1',
  model: 'qwen3:14b',
  hasApiKey: true,
};

describe('an AI endpoint form', () => {
  it('starts from what is saved, with the key field empty', () => {
    expect(toEndpointForm(saved, 'anthropic')).toEqual({
      protocol: 'openai',
      baseUrl: 'http://127.0.0.1:11434/v1',
      model: 'qwen3:14b',
      apiKey: undefined,
    });
    expect(toEndpointForm(undefined, 'anthropic')).toMatchObject({ protocol: 'anthropic' });
  });

  it('needs an address and model, except for Anthropic, which fills them in', () => {
    const empty = toEndpointForm(undefined, 'openai');
    expect(Object.keys(endpointProblems(empty))).toEqual(['baseUrl', 'model']);
    expect(endpointProblems({ ...empty, protocol: 'anthropic' })).toEqual({});
  });

  it('refuses an address that is not http, or that carries a key', () => {
    const form = toEndpointForm(saved, 'openai');
    expect(endpointProblems({ ...form, baseUrl: 'ftp://model' })['baseUrl']).toMatch(/http/);
    expect(endpointProblems({ ...form, baseUrl: 'http://user:sk-test@model/v1' })['baseUrl']).toBe(
      'Put the key in its own field, not in the address.',
    );
    expect(endpointProblems({ ...form, baseUrl: 'http://model/v1?key=sk-test' })).toHaveProperty(
      'baseUrl',
    );
  });

  it('sends only what changed, and a key only when one is typed or removed', () => {
    const form = toEndpointForm(saved, 'openai');
    expect(endpointChanges(form, saved)).toEqual({});
    expect(endpointChanges({ ...form, model: ' qwen3:32b ' }, saved)).toEqual({
      model: 'qwen3:32b',
    });
    expect(endpointChanges({ ...form, apiKey: 'sk-test' }, saved)).toEqual({ apiKey: 'sk-test' });
    expect(endpointChanges({ ...form, apiKey: null }, saved)).toEqual({ apiKey: null });
    expect(endpointChanges({ ...form, apiKey: '' }, saved)).toEqual({});
  });

  it('counts a new endpoint as changed once something is typed, or Anthropic is chosen', () => {
    const empty = toEndpointForm(undefined, 'openai');
    expect(endpointChanges(empty, undefined)).toEqual({});
    expect(endpointChanges({ ...empty, model: 'qwen3:14b' }, undefined)).toEqual({
      protocol: 'openai',
      model: 'qwen3:14b',
    });
    expect(endpointChanges({ ...empty, protocol: 'anthropic' }, undefined)).toEqual({
      protocol: 'anthropic',
    });
  });

  it('warns that a new address forgets the saved key', () => {
    const form = toEndpointForm(saved, 'openai');
    expect(dropsKey(form, saved)).toBe(false);
    expect(dropsKey({ ...form, baseUrl: 'http://127.0.0.1:11434/other' }, saved)).toBe(false);
    expect(dropsKey({ ...form, baseUrl: 'http://127.0.0.2:11434/v1' }, saved)).toBe(true);
    expect(dropsKey({ ...form, baseUrl: 'http://127.0.0.2/v1', apiKey: 'sk-test' }, saved)).toBe(
      false,
    );
  });

  it('takes a timeout of whole seconds, up to ten minutes', () => {
    expect(timeoutProblem('30')).toBeUndefined();
    expect(timeoutProblem('0')).toBeDefined();
    expect(timeoutProblem('2.5')).toBeDefined();
    expect(timeoutProblem('601')).toBeDefined();
    expect(timeoutProblem('')).toBeDefined();
  });
});
