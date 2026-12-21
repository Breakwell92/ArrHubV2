import { z } from 'zod';
import { IsoDateTimeSchema } from '../domain/index.js';
import { defineRoute } from './route.js';

/*
 * The AI panel's chat. The server keeps each conversation in memory, for the device that started
 * it, until the server restarts. A message is sent with POST /api/chat, which answers with an
 * event stream for that one turn: the model's text as it comes, the tools it calls and their
 * results, and a request to confirm before a tool changes anything.
 *
 * Only the user's own words go up. The UI may show names next to the ids in tool results, but
 * those names never go back into the conversation: the server builds what the model sees.
 */

export const ChatConversationIdSchema = z.uuid();
export type ChatConversationId = z.infer<typeof ChatConversationIdSchema>;

/** The longest message a user can send. */
export const chatMessageMaxLength = 4000;

export const ChatSendSchema = z.strictObject({
  /** Left out to start a new conversation. Its id comes in the `start` event. */
  conversationId: ChatConversationIdSchema.optional(),
  message: z.string().trim().min(1).max(chatMessageMaxLength),
});
export type ChatSend = z.infer<typeof ChatSendSchema>;

const callId = z.string().min(1);
const toolName = z.string().min(1);

/**
 * - `answered`: the model finished its answer.
 * - `round_limit`: it kept calling tools, so it was stopped. Its last calls were not run.
 * - `unavailable`: no model answered; an `unavailable` event says why.
 * - `failed`: the model stopped part way; an `error` event says why.
 * - `stopped`: the stream was closed, or the server is stopping.
 */
export const ChatDoneReasonSchema = z.enum([
  'answered',
  'round_limit',
  'unavailable',
  'failed',
  'stopped',
]);
export type ChatDoneReason = z.infer<typeof ChatDoneReasonSchema>;

/** How a request to confirm ended. Only `accepted` lets the tool go on; the rest change nothing. */
export const ChatConfirmOutcomeSchema = z.enum(['accepted', 'declined', 'timed_out', 'cancelled']);
export type ChatConfirmOutcome = z.infer<typeof ChatConfirmOutcomeSchema>;

/** The JSON in the data of each event of a chat stream. Clients ignore types they don't know. */
export const ChatEventSchema = z.discriminatedUnion('type', [
  // Always first.
  z.strictObject({ type: z.literal('start'), conversationId: ChatConversationIdSchema }),
  // The next piece of the model's answer. Append it.
  z.strictObject({ type: z.literal('text'), text: z.string() }),
  z.strictObject({
    type: z.literal('tool_call'),
    callId,
    tool: toolName,
    input: z.record(z.string(), z.unknown()),
  }),
  // A tool wants to change something. Show a confirm card, and answer with
  // POST /api/chat/:conversationId/confirm. No answer by expiresAt counts as no.
  z.strictObject({
    type: z.literal('confirm'),
    confirmId: z.string().min(1),
    callId,
    tool: toolName,
    message: z.string(),
    expiresAt: IsoDateTimeSchema,
  }),
  z.strictObject({
    type: z.literal('confirm_closed'),
    confirmId: z.string().min(1),
    outcome: ChatConfirmOutcomeSchema,
  }),
  // What the model was told, after keys, links and folders were taken out.
  z.strictObject({
    type: z.literal('tool_result'),
    callId,
    tool: toolName,
    isError: z.boolean(),
    content: z.string(),
  }),
  // No AI is set up or none answered. The panel says AI is unavailable.
  z.strictObject({ type: z.literal('unavailable'), reason: z.string() }),
  z.strictObject({ type: z.literal('error'), message: z.string() }),
  // Always last. The stream ends after it.
  z.strictObject({
    type: z.literal('done'),
    reason: ChatDoneReasonSchema,
    endpoint: z.enum(['local', 'frontier']).optional(),
    model: z.string().optional(),
  }),
]);
export type ChatEvent = z.infer<typeof ChatEventSchema>;

export const encodeChatEvent = (event: ChatEvent): string => `data: ${JSON.stringify(event)}\n\n`;

export const ChatConfirmSchema = z.strictObject({
  confirmId: z.string().min(1),
  confirm: z.boolean(),
});
export type ChatConfirm = z.infer<typeof ChatConfirmSchema>;

export const ChatStatusSchema = z.strictObject({
  /** Whether a model is set up. Whether it answers is only known once it is asked. */
  available: z.boolean(),
  reason: z.string().optional(),
});
export type ChatStatus = z.infer<typeof ChatStatusSchema>;

export const ChatToolCallEntrySchema = z.strictObject({
  callId,
  tool: toolName,
  input: z.record(z.string(), z.unknown()),
});

export const ChatEntrySchema = z.discriminatedUnion('role', [
  z.strictObject({ role: z.literal('user'), text: z.string() }),
  z.strictObject({
    role: z.literal('assistant'),
    text: z.string(),
    toolCalls: z.array(ChatToolCallEntrySchema),
  }),
  z.strictObject({
    role: z.literal('tool'),
    callId,
    tool: toolName,
    isError: z.boolean(),
    content: z.string(),
  }),
]);
export type ChatEntry = z.infer<typeof ChatEntrySchema>;

export const ChatConversationSchema = z.strictObject({
  conversationId: ChatConversationIdSchema,
  entries: z.array(ChatEntrySchema),
  /** A turn is still streaming. Another message is refused until it ends. */
  running: z.boolean(),
  /** A confirmation that is waiting, so a reloaded page can show its card again. */
  pendingConfirm: z
    .strictObject({
      confirmId: z.string().min(1),
      callId,
      tool: toolName,
      message: z.string(),
      expiresAt: IsoDateTimeSchema,
    })
    .optional(),
});
export type ChatConversation = z.infer<typeof ChatConversationSchema>;

const conversationParams = z.strictObject({ conversationId: ChatConversationIdSchema });

export const chatRoutes = {
  // Before the routes with :conversationId, so a mock that tries them in order finds it.
  status: defineRoute({
    method: 'GET',
    path: '/api/chat/status',
    summary: 'Whether the AI chat can be used',
    auth: 'device',
    responses: { 200: ChatStatusSchema },
  }),
  send: defineRoute({
    method: 'POST',
    path: '/api/chat',
    summary: "Sends a message and streams the model's answer as server-sent events",
    auth: 'device',
    body: ChatSendSchema,
    responses: { 200: { contentType: 'text/event-stream', schema: ChatEventSchema } },
    errors: [404, 409],
  }),
  get: defineRoute({
    method: 'GET',
    path: '/api/chat/:conversationId',
    summary: 'A conversation of this device',
    auth: 'device',
    params: conversationParams,
    responses: { 200: ChatConversationSchema },
    errors: [404],
  }),
  confirm: defineRoute({
    method: 'POST',
    path: '/api/chat/:conversationId/confirm',
    summary: 'Answers a request to confirm. No changes nothing',
    auth: 'device',
    params: conversationParams,
    body: ChatConfirmSchema,
    responses: { 204: null },
    errors: [404],
  }),
  remove: defineRoute({
    method: 'DELETE',
    path: '/api/chat/:conversationId',
    summary: 'Forgets a conversation, and stops its turn if one is running',
    auth: 'device',
    params: conversationParams,
    responses: { 204: null },
    errors: [404],
  }),
};
