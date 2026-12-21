import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';

/*
 * A scripted model behind an OpenAI-compatible chat completions endpoint on loopback, for the
 * eval's own tests: it checks the harness without a GPU. Each request is answered by the script,
 * from the conversation so far, whole rather than streamed, as some servers do.
 */

/** A message as the OpenAI chat completions API sends it. */
export interface OpenAiMessage {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string | null;
  tool_call_id?: string;
  tool_calls?: { id: string; function: { name: string; arguments: string } }[];
}

export interface ScriptRequest {
  model: string;
  messages: OpenAiMessage[];
  tools: { function: { name: string; description: string; parameters: unknown } }[];
}

/** One answer: text, tool calls, or both. `arguments` as a string is sent as it is. */
export interface ScriptAnswer {
  text?: string;
  calls?: { name: string; arguments: Record<string, unknown> | string }[];
}

export type Script = (request: ScriptRequest) => ScriptAnswer;

export interface FakeModel {
  /** Such as `http://127.0.0.1:50123/v1`. */
  url: string;
  requests: ScriptRequest[];
  close: () => Promise<void>;
}

export const startFakeModel = async (script: Script, port = 0): Promise<FakeModel> => {
  const requests: ScriptRequest[] = [];
  let calls = 0;
  const server = createServer((request, response) => {
    const chunks: Buffer[] = [];
    request.on('data', (chunk: Buffer) => chunks.push(chunk));
    request.on('end', () => {
      if (request.method !== 'POST' || !request.url?.endsWith('/chat/completions')) {
        response.writeHead(404).end();
        return;
      }
      const body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as ScriptRequest;
      requests.push(body);
      let answer: ScriptAnswer;
      try {
        answer = script(body);
      } catch (error) {
        response.writeHead(500, { 'content-type': 'application/json' });
        response.end(JSON.stringify({ error: { message: String(error) } }));
        return;
      }
      const toolCalls = (answer.calls ?? []).map((call) => {
        calls += 1;
        return {
          id: `call_${String(calls)}`,
          type: 'function',
          function: {
            name: call.name,
            arguments:
              typeof call.arguments === 'string' ? call.arguments : JSON.stringify(call.arguments),
          },
        };
      });
      response.writeHead(200, { 'content-type': 'application/json' });
      response.end(
        JSON.stringify({
          id: 'chatcmpl-fake',
          object: 'chat.completion',
          model: body.model,
          choices: [
            {
              index: 0,
              message: {
                role: 'assistant',
                content: answer.text ?? null,
                ...(toolCalls.length > 0 && { tool_calls: toolCalls }),
              },
              finish_reason: toolCalls.length > 0 ? 'tool_calls' : 'stop',
            },
          ],
        }),
      );
    });
  });
  await new Promise<void>((resolve) => server.listen(port, '127.0.0.1', resolve));
  const address = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${String(address.port)}/v1`,
    requests,
    close: () =>
      new Promise((resolve) => {
        server.closeAllConnections();
        server.close(() => {
          resolve();
        });
      }),
  };
};

/** The tool results so far, newest last, each parsed as JSON where it is JSON. */
export const toolResults = (request: ScriptRequest): unknown[] =>
  request.messages
    .filter(({ role }) => role === 'tool')
    .map(({ content }) => {
      try {
        return JSON.parse(content ?? '') as unknown;
      } catch {
        return content;
      }
    });

/** How many answers the model has given in this conversation. */
export const turnsSoFar = (request: ScriptRequest): number =>
  request.messages.filter(({ role }) => role === 'assistant').length;

/**
 * A script of steps, one for each answer of a conversation: step n gets the tool results so far
 * and answers the n-th time the model is asked. Past the last step, it answers the last again.
 */
export const steps =
  (...list: ((results: unknown[]) => ScriptAnswer)[]): Script =>
  (request) => {
    const step = list[Math.min(turnsSoFar(request), list.length - 1)];
    if (!step) throw new Error('the script has no steps');
    return step(toolResults(request));
  };
