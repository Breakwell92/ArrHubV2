import type { AiEndpointSettings } from '@arrhub/contracts';
import type { AiConfigChanges } from './ai-settings-store';

export type AiProtocol = AiEndpointSettings['protocol'];
export type AiEndpointChanges = NonNullable<AiConfigChanges['local']>;

export const protocolNames: Record<AiProtocol, string> = {
  anthropic: 'Anthropic',
  openai: 'OpenAI-compatible',
};

export interface EndpointForm {
  protocol: AiProtocol;
  baseUrl: string;
  model: string;
  /** `undefined` keeps the saved key, a string replaces it and `null` removes it. */
  apiKey: string | null | undefined;
}

export const toEndpointForm = (
  saved: AiEndpointSettings | undefined,
  protocol: AiProtocol,
): EndpointForm => ({
  protocol: saved?.protocol ?? protocol,
  baseUrl: saved?.baseUrl ?? '',
  model: saved?.model ?? '',
  apiKey: undefined,
});

/** Anthropic's address and current model are filled in by the server when left empty. */
export const fillsDefaults = (form: EndpointForm) => form.protocol === 'anthropic';

/** Why an address can't be used, or undefined when it can. */
const addressProblem = (address: string, optional: boolean): string | undefined => {
  if (address === '') return optional ? undefined : 'Give the address of the model server.';
  let url: URL;
  try {
    url = new URL(address);
  } catch {
    return 'Give an http or https address, such as http://127.0.0.1:11434/v1.';
  }
  if (!['http:', 'https:'].includes(url.protocol)) {
    return 'Give an http or https address, such as http://127.0.0.1:11434/v1.';
  }
  // The server refuses these too: a key belongs in its own field, where it is kept secret.
  if (url.username || url.password || url.search) {
    return 'Put the key in its own field, not in the address.';
  }
  return undefined;
};

/** What is wrong with the endpoint, by field. Empty when it can be saved. */
export const endpointProblems = (form: EndpointForm): Record<string, string> => {
  const problems: Record<string, string> = {};
  const optional = fillsDefaults(form);
  const address = addressProblem(form.baseUrl.trim(), optional);
  if (address) problems['baseUrl'] = address;
  if (form.model.trim() === '' && !optional) problems['model'] = 'Give the name of the model.';
  return problems;
};

/** The PATCH body for what changed in one endpoint. Empty when nothing did. */
export const endpointChanges = (
  form: EndpointForm,
  saved: AiEndpointSettings | undefined,
): AiEndpointChanges => {
  const changes: AiEndpointChanges = {};
  if (saved?.protocol !== form.protocol) changes.protocol = form.protocol;
  const baseUrl = form.baseUrl.trim();
  if (baseUrl !== '' && baseUrl !== saved?.baseUrl) changes.baseUrl = baseUrl;
  const model = form.model.trim();
  if (model !== '' && model !== saved?.model) changes.model = model;
  if (form.apiKey === null) changes.apiKey = null;
  else if (form.apiKey) changes.apiKey = form.apiKey;
  // A new endpoint with nothing typed in is no change, whichever API is chosen.
  const typed = Object.keys(changes).filter((field) => field !== 'protocol');
  if (!saved && typed.length === 0 && !fillsDefaults(form)) return {};
  return changes;
};

/** A timeout the server takes: a whole number of seconds, from 1 to 600. */
export const timeoutProblem = (seconds: number | string): string | undefined => {
  const value = Number(seconds);
  return Number.isInteger(value) && value >= 1 && value <= 600
    ? undefined
    : 'Give a whole number of seconds, from 1 to 600.';
};

const originOf = (address: string) => {
  try {
    return new URL(address).origin;
  } catch {
    return undefined;
  }
};

/**
 * Whether saving forgets the saved key: the server keeps it only for the same address, so a
 * changed one can't be used to send it somewhere else.
 */
export const dropsKey = (form: EndpointForm, saved: AiEndpointSettings | undefined): boolean =>
  saved?.hasApiKey === true &&
  form.apiKey === undefined &&
  form.baseUrl.trim() !== '' &&
  originOf(form.baseUrl.trim()) !== originOf(saved.baseUrl);
