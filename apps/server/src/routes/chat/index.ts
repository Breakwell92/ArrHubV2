import { randomUUID } from 'node:crypto';
import { chatSystemPrompt, isChatModel, runChatTurn } from '@arrhub/ai';
import type { ChatLimits } from '@arrhub/ai';
import { chatRoutes, encodeChatEvent } from '@arrhub/contracts';
import type { ChatConfirmOutcome, ChatEvent } from '@arrhub/contracts';
import { loadTools } from '@arrhub/mcp';
import type { Tool } from '@arrhub/mcp';
import type { FastifyRequest } from 'fastify';
import { defineFeature } from '../../app/feature.js';
import type { Feature } from '../../app/feature.js';
import { fail } from '../../app/problem.js';
import { createInternalApi } from '../mcp/internal-api.js';
import { ChatStore, toEntries } from './store.js';
import type { ChatStoreOptions, Conversation } from './store.js';
import { createChatTools } from './tools.js';
import type { AskPerson } from './tools.js';

// Comments keep proxies and the browser from taking a quiet stream for a dead one.
const heartbeatMs = 10_000;
const heartbeat = ': heartbeat\n\n';

export interface ChatFeatureOptions {
  /** Left out, the tools in the MCP package's tools folder, as /mcp has. */
  tools?: readonly Tool[];
  /** How long a request to confirm waits for an answer. No answer is a no. */
  confirmTimeoutMs?: number;
  limits?: Partial<ChatLimits>;
  store?: ChatStoreOptions;
}

const ownerOf = ({ caller }: FastifyRequest): string =>
  caller?.kind === 'device' ? caller.device.id : 'admin';

/**
 * The AI panel's chat: the model in the AI settings, with its fallback, talks with the user and
 * calls ArrHub's own MCP tools, in process. A tool that changes something asks the user first,
 * and the turn waits for the answer. Conversations are kept in memory, for each device.
 *
 * The model sees the fixed system prompt, the user's own words, its own answers, and tool
 * results, which passed the TMDB check and were scrubbed of keys, links and folders. Nothing else:
 * no library titles, and no names the UI shows next to ids.
 */
export const createChatFeature = ({
  tools,
  confirmTimeoutMs = 5 * 60_000,
  limits,
  store: storeOptions,
}: ChatFeatureOptions = {}): Feature =>
  defineFeature(async ({ route, app, auth, registry, log }) => {
    const api = createInternalApi(app, auth.createInternalToken());
    const chatTools = createChatTools({
      tools: tools ?? (await loadTools()),
      api,
      onError: (error, tool) => {
        log.warn({ err: error, tool }, 'a chat tool failed');
      },
    });
    const store = new ChatStore(storeOptions);
    const modelOf = () => (isChatModel(registry.ai) ? registry.ai : undefined);

    // An open stream would otherwise keep the server from closing.
    app.addHook('preClose', () => {
      for (const conversation of store.all()) conversation.turn?.abort();
      return Promise.resolve();
    });

    const find = (request: FastifyRequest, conversationId: string): Conversation =>
      store.get(ownerOf(request), conversationId) ?? fail(404, 'No such conversation');

    /** Shows a confirm card and waits for its answer, a timeout, or the end of the turn. */
    const asker =
      (
        conversation: Conversation,
        send: (event: ChatEvent) => void,
        signal: AbortSignal,
      ): AskPerson =>
      ({ tool, callId, message }) =>
        new Promise<boolean>((resolve) => {
          const confirmId = randomUUID();
          const expiresAt = new Date(Date.now() + confirmTimeoutMs).toISOString();
          let settled = false;
          const finish = (outcome: ChatConfirmOutcome) => {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            signal.removeEventListener('abort', cancel);
            if (conversation.pending?.confirmId === confirmId) delete conversation.pending;
            send({ type: 'confirm_closed', confirmId, outcome });
            resolve(outcome === 'accepted');
          };
          const cancel = () => {
            finish('cancelled');
          };
          const timer = setTimeout(() => {
            finish('timed_out');
          }, confirmTimeoutMs);
          signal.addEventListener('abort', cancel, { once: true });
          conversation.pending = { confirmId, callId, tool, message, expiresAt, answer: finish };
          send({ type: 'confirm', confirmId, callId, tool, message, expiresAt });
          if (signal.aborted) cancel();
        });

    route(chatRoutes.status).handle(() =>
      modelOf() ? { available: true } : { available: false, reason: 'No AI is set up' },
    );

    route(chatRoutes.send).handle(({ body }, request, reply) => {
      const owner = ownerOf(request);
      const conversation =
        body.conversationId === undefined
          ? store.create(owner)
          : find(request, body.conversationId);
      if (conversation.turn) fail(409, 'A message of this conversation is still being answered');
      const turn = new AbortController();
      conversation.turn = turn;

      reply.hijack();
      const stream = reply.raw;
      const send = (event: ChatEvent) => {
        if (!stream.destroyed && !stream.writableEnded) stream.write(encodeChatEvent(event));
      };
      stream.on('close', () => {
        turn.abort();
      });
      // The client may have left while its token was checked.
      if (stream.destroyed) turn.abort();
      stream.writeHead(200, {
        'content-type': 'text/event-stream',
        'cache-control': 'no-store',
        connection: 'close',
        // Stops nginx from holding events back.
        'x-accel-buffering': 'no',
      });
      const beat = setInterval(() => {
        if (!stream.destroyed && !stream.writableEnded) stream.write(heartbeat);
      }, heartbeatMs);
      send({ type: 'start', conversationId: conversation.id });

      runChatTurn({
        model: modelOf(),
        system: chatSystemPrompt,
        messages: conversation.messages,
        userText: body.message,
        tools: chatTools.specs,
        runTool: (call, signal) => chatTools.run(call, signal, asker(conversation, send, signal)),
        emit: send,
        signal: turn.signal,
        ...(limits && { limits }),
      })
        .catch((error: unknown) => {
          // The conversation's content stays out of the log.
          log.error({ err: error }, 'a chat turn failed');
          send({ type: 'error', message: 'The chat failed. The server log says why.' });
          send({ type: 'done', reason: 'failed' });
        })
        .finally(() => {
          clearInterval(beat);
          if (conversation.turn === turn) delete conversation.turn;
          store.trim(conversation);
          stream.end();
        });
      return reply;
    });

    route(chatRoutes.get).handle(({ params }, request) => {
      const { id, messages, turn, pending } = find(request, params.conversationId);
      return {
        conversationId: id,
        entries: toEntries(messages),
        running: turn !== undefined,
        ...(pending && {
          pendingConfirm: {
            confirmId: pending.confirmId,
            callId: pending.callId,
            tool: pending.tool,
            message: pending.message,
            expiresAt: pending.expiresAt,
          },
        }),
      };
    });

    route(chatRoutes.confirm).handle(({ params, body }, request) => {
      const { pending } = find(request, params.conversationId);
      if (pending?.confirmId !== body.confirmId) {
        fail(404, 'Nothing is waiting for that answer');
        return;
      }
      pending.answer(body.confirm ? 'accepted' : 'declined');
    });

    route(chatRoutes.remove).handle(({ params }, request) => {
      const conversation = find(request, params.conversationId);
      conversation.turn?.abort();
      store.remove(conversation);
    });
  });

export default createChatFeature();
