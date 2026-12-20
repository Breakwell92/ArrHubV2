import { ApiError } from '@arrhub/contracts/client';
import { expect, it } from 'vitest';
import { fieldErrors, isWebAddress, problemMessage } from './problem';

const refused = new ApiError({
  type: 'urn:arrhub:problem:validation-failed',
  title: 'The request is not valid',
  status: 400,
  errors: [{ path: 'body.categories.film', message: 'must start with arrhub-' }],
});

it('says what the server refused, field by field', () => {
  expect(problemMessage(refused)).toBe('The request is not valid');
  expect(fieldErrors(refused)).toEqual({ 'categories.film': 'must start with arrhub-' });
});

it('blames the connection when there is no answer', () => {
  expect(problemMessage(new TypeError('Failed to fetch'))).toMatch(/didn't answer/);
  expect(fieldErrors(new TypeError('Failed to fetch'))).toEqual({});
});

it('takes only web addresses', () => {
  expect(isWebAddress('http://192.168.1.10:8191')).toBe(true);
  expect(isWebAddress('https://example.com/torznab')).toBe(true);
  expect(isWebAddress('ftp://example.com')).toBe(false);
  expect(isWebAddress('192.168.1.10:8191')).toBe(false);
  expect(isWebAddress('')).toBe(false);
});
