import type { AiEndpointSettings } from '@arrhub/contracts';

/** One model to ask. The key is a secret: never log it or put it in a message. */
export interface AiEndpoint {
  protocol: AiEndpointSettings['protocol'];
  baseUrl: string;
  model: string;
  apiKey?: string | undefined;
}

/** Anthropic's API, and the model it uses when none is given. */
export const anthropicDefaults = {
  baseUrl: 'https://api.anthropic.com',
  model: 'claude-sonnet-5-5',
};
// The latest version, from https://platform.claude.com/docs/en/api/versioning.
export const anthropicVersion = '2026-10-21';
// Thinking counts toward this. The answers asked for are small.
export const anthropicMaxTokens = 8192;

/**
 * - `schema`: the server holds the model to the JSON schema.
 * - `instructed`: the schema is in the system prompt, for servers that refuse the first.
 */
export type OutputMode = 'schema' | 'instructed';

/**
 * - `down`: no connection, busy, or a server error. Worth a pause before asking again.
 * - `refused`: a setting is wrong, such as the key or the model.
 * - `rejected`: a 400 or 422, which may mean the server can't do structured output.
 * - `bad`: it answered with something that isn't JSON.
 */
export type EndpointErrorKind = 'down' | 'refused' | 'rejected' | 'bad';

/** Why an endpoint gave no answer. The message never holds the address or the key. */
export class EndpointError extends Error {
  override readonly name = 'EndpointError';

  constructor(
    readonly kind: EndpointErrorKind,
    message: string,
  ) {
    super(message);
  }
}

export interface Question {
  system: string;
  prompt: string;
  jsonSchema: Record<string, unknown>;
}

/** The address of the API's root. A bare host gets `/v1`, as Ollama and Anthropic use. */
export const apiRoot = (baseUrl: string): string => {
  const url = new URL(baseUrl);
  const path = url.pathname.replace(/\/+$/, '');
  return `${url.origin}${path === '' ? '/v1' : path}`;
};

export const headersFor = ({ protocol, apiKey }: AiEndpoint): Record<string, string> => {
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (protocol === 'anthropic') {
    headers['anthropic-version'] = anthropicVersion;
    if (apiKey) headers['x-api-key'] = apiKey;
  } else if (apiKey) {
    headers.authorization = `Bearer ${apiKey}`;
  }
  return headers;
};

/** The code of a network failure, such as ECONNREFUSED, which says why without the address. */
export const codeOf = (error: unknown): string => {
  const cause: unknown = error instanceof Error ? error.cause : undefined;
  const code = cause instanceof Error && 'code' in cause ? cause.code : undefined;
  return typeof code === 'string' && /^[A-Z_]+$/.test(code) ? ` (${code})` : '';
};

export const errorFor = (status: number): EndpointError => {
  if (status === 401 || status === 403)
    return new EndpointError('refused', 'the API key was refused');
  if (status === 404) return new EndpointError('refused', 'the model or address was not found');
  if (status === 400 || status === 422) {
    return new EndpointError('rejected', `it refused the request (HTTP ${String(status)})`);
  }
  if (status === 429) return new EndpointError('down', 'it asked us to slow down');
  if (status === 503 || status === 529) return new EndpointError('down', 'it is busy');
  return new EndpointError('down', `it answered with HTTP ${String(status)}`);
};

/** Sends a request. A timeout or abort rejects with the signal's reason. */
const send = async (
  endpoint: AiEndpoint,
  path: string,
  init: { body?: object },
  signal: AbortSignal,
): Promise<unknown> => {
  let response: Response;
  try {
    response = await fetch(`${apiRoot(endpoint.baseUrl)}${path}`, {
      method: init.body ? 'POST' : 'GET',
      headers: headersFor(endpoint),
      ...(init.body && { body: JSON.stringify(init.body) }),
      signal,
    });
  } catch (error) {
    if (signal.aborted) throw signal.reason;
    throw new EndpointError('down', `could not connect${codeOf(error)}`);
  }
  if (!response.ok) {
    await response.body?.cancel();
    throw errorFor(response.status);
  }
  try {
    return await response.json();
  } catch {
    if (signal.aborted) throw signal.reason;
    throw new EndpointError('bad', 'it answered with something other than JSON');
  }
};

const instructions = (system: string, jsonSchema: object) =>
  `${system}\n\nAnswer with JSON only, matching this JSON schema:\n${JSON.stringify(jsonSchema)}`;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** The text of an OpenAI-compatible answer, or undefined when there is none. */
const openAiText = (body: unknown): string | undefined => {
  const choices = isRecord(body) ? body.choices : undefined;
  const first: unknown = Array.isArray(choices) ? choices[0] : undefined;
  const message = isRecord(first) ? first.message : undefined;
  if (!isRecord(first) || !isRecord(message) || first.finish_reason === 'length') return undefined;
  return typeof message.content === 'string' ? message.content : undefined;
};

/** The text of an Anthropic answer. Thinking blocks are skipped. */
const anthropicText = (body: unknown): string | undefined => {
  if (!isRecord(body) || !Array.isArray(body.content)) return undefined;
  // A refusal or a cut-off answer isn't one to read.
  if (body.stop_reason === 'refusal' || body.stop_reason === 'max_tokens') return undefined;
  const texts = body.content.flatMap((block: unknown) =>
    isRecord(block) && block.type === 'text' && typeof block.text === 'string' ? [block.text] : [],
  );
  return texts.length > 0 ? texts.join('') : undefined;
};

/** Asks once, and gives the answer's text. Undefined means it answered without any. */
export const ask = async (
  endpoint: AiEndpoint,
  { system, prompt, jsonSchema }: Question,
  mode: OutputMode,
  signal: AbortSignal,
): Promise<string | undefined> => {
  const systemText = mode === 'schema' ? system : instructions(system, jsonSchema);
  if (endpoint.protocol === 'anthropic') {
    const body = await send(
      endpoint,
      '/messages',
      {
        body: {
          model: endpoint.model,
          max_tokens: anthropicMaxTokens,
          system: systemText,
          messages: [{ role: 'user', content: prompt }],
          ...(mode === 'schema' && {
            output_config: { format: { type: 'json_schema', schema: jsonSchema } },
          }),
        },
      },
      signal,
    );
    return anthropicText(body);
  }
  const body = await send(
    endpoint,
    '/chat/completions',
    {
      body: {
        model: endpoint.model,
        messages: [
          { role: 'system', content: systemText },
          { role: 'user', content: prompt },
        ],
        stream: false,
        response_format:
          mode === 'schema'
            ? { type: 'json_schema', json_schema: { name: 'answer', schema: jsonSchema } }
            : { type: 'json_object' },
      },
    },
    signal,
  );
  return openAiText(body);
};

/** Whether the server answers, by listing its models. Costs no generation. */
export const ping = async (endpoint: AiEndpoint, signal: AbortSignal): Promise<void> => {
  await send(endpoint, '/models', {}, signal);
};
