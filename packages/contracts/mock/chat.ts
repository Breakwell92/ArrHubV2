import {
  type ChatConfirmOutcome,
  type ChatConversation,
  type ChatEntry,
  type ChatEvent,
  type ChatStatus,
  encodeChatEvent,
  type RouteInput,
  type Routes,
} from '@arrhub/contracts';
import { fail } from './problem.js';
import type { MockState } from './seed.js';

/*
 * A scripted chat, so the AI panel can be built without a model. It never calls one. What it
 * answers depends on words in the message:
 *
 * - "grab" or "download": searches, then asks to confirm a grab, and waits for the answer.
 * - "library" or "have": looks at the library.
 * - "fail": stops part way, as a model that breaks off would.
 * - anything else: a short answer with no tools.
 *
 * With no model set up in the AI settings, it answers that AI is unavailable.
 */

type Pending = NonNullable<ChatConversation['pendingConfirm']> & {
  answer: (outcome: ChatConfirmOutcome) => void;
};

interface MockConversation {
  owner: string;
  entries: ChatEntry[];
  running: boolean;
  pending?: Pending;
}

const confirmTimeoutMs = 120_000;
const pieceDelayMs = 15;

const releaseName = 'Example.Film.2024.1080p.WEB-DL.DDP5.1.H.264-MOCK';

const pieces = (text: string) => text.match(/\S+\s*/g) ?? [text];

const wait = (ms: number) =>
  new Promise<void>((resolve) => {
    setTimeout(resolve, ms);
  });

export const createMockChat = (state: MockState) => {
  const conversations = new Map<string, MockConversation>();
  let calls = 0;

  const ownerOf = (request: Request) => request.headers.get('authorization') ?? 'anyone';

  const status = (): ChatStatus => {
    const { local, frontier, fallback } = state.ai;
    return local || (fallback === 'frontier' && frontier)
      ? { available: true }
      : { available: false, reason: 'No AI is set up' };
  };

  const find = (request: Request, conversationId: string): MockConversation => {
    const found = conversations.get(conversationId);
    // Another device's conversation is as good as missing.
    if (!found || found.owner !== ownerOf(request)) return fail(404, 'No such conversation');
    return found;
  };

  /** Runs the script for one message, sending each event as it happens. */
  const script = async (
    conversation: MockConversation,
    conversationId: string,
    message: string,
    send: (event: ChatEvent) => void,
  ) => {
    send({ type: 'start', conversationId });
    const { available, reason = 'No AI is set up' } = status();
    if (!available) {
      send({ type: 'unavailable', reason });
      send({ type: 'done', reason: 'unavailable' });
      return;
    }
    conversation.entries.push({ role: 'user', text: message });
    const by = { endpoint: 'local' as const, model: state.ai.local?.model ?? 'mock-model' };

    let said = '';
    const say = async (text: string) => {
      for (const piece of pieces(text)) {
        await wait(pieceDelayMs);
        said += piece;
        send({ type: 'text', text: piece });
      }
    };
    const callTool = (tool: string, input: Record<string, unknown>) => {
      calls += 1;
      const callId = `call_mock_${String(calls)}`;
      conversation.entries.push({
        role: 'assistant',
        text: said,
        toolCalls: [{ callId, tool, input }],
      });
      said = '';
      send({ type: 'tool_call', callId, tool, input });
      return callId;
    };
    const result = (callId: string, tool: string, content: string, isError = false) => {
      conversation.entries.push({ role: 'tool', callId, tool, isError, content });
      send({ type: 'tool_result', callId, tool, isError, content });
    };
    const finish = () => {
      conversation.entries.push({ role: 'assistant', text: said, toolCalls: [] });
      send({ type: 'done', reason: 'answered', ...by });
    };

    if (/\bfail/i.test(message)) {
      await say('Let me think about');
      send({ type: 'error', message: 'The local model: the connection broke part way through' });
      conversation.entries.splice(-1);
      send({ type: 'done', reason: 'failed', ...by });
      return;
    }

    if (/\b(grab|download)/i.test(message)) {
      const titleId = state.titles[0]?.id ?? 'title';
      await say("I'll search for releases first.");
      const search = callTool('search_releases', { titleId });
      await wait(300);
      result(
        search,
        'search_releases',
        JSON.stringify({
          searchId: 'mock-search',
          pick: { releaseId: 'mock-release-1', name: releaseName, reason: 'Best quality match' },
          releases: [{ releaseId: 'mock-release-1', name: releaseName, language: 'match' }],
        }),
      );
      await say(`The best match is ${releaseName}. I'll ask you before grabbing it.`);
      const grab = callTool('grab_release', {
        searchId: 'mock-search',
        releaseId: 'mock-release-1',
      });
      const confirmId = `confirm_mock_${String(calls)}`;
      const expiresAt = new Date(Date.now() + confirmTimeoutMs).toISOString();
      const question = `Grab this release? ${releaseName} (1080p WEB-DL, 4.2 GB, 40 seeders).`;
      const confirmed = await new Promise<boolean>((resolve) => {
        const timer = setTimeout(() => {
          delete conversation.pending;
          send({ type: 'confirm_closed', confirmId, outcome: 'timed_out' });
          resolve(false);
        }, confirmTimeoutMs);
        conversation.pending = {
          confirmId,
          callId: grab,
          tool: 'grab_release',
          message: question,
          expiresAt,
          answer: (outcome) => {
            clearTimeout(timer);
            delete conversation.pending;
            send({ type: 'confirm_closed', confirmId, outcome });
            resolve(outcome === 'accepted');
          },
        };
        send({
          type: 'confirm',
          confirmId,
          callId: grab,
          tool: 'grab_release',
          message: question,
          expiresAt,
        });
      });
      if (confirmed) {
        result(
          grab,
          'grab_release',
          JSON.stringify({ grabbed: true, grabId: 'mock-grab', name: releaseName, asked: true }),
        );
        await say('Done: it is on its way to the download client.');
      } else {
        result(grab, 'grab_release', 'The user did not confirm, so nothing changed.');
        await say("OK, I didn't grab it. Nothing changed.");
      }
      finish();
      return;
    }

    if (/\b(library|have)\b/i.test(message)) {
      await say("I'll look at your library.");
      const call = callTool('get_library', { limit: 20 });
      await wait(200);
      const titles = state.titles.slice(0, 3).map((title) => ({
        titleId: title.id,
        mediaType: title.mediaType,
        monitored: title.monitored,
      }));
      result(call, 'get_library', JSON.stringify({ total: state.titles.length, titles }));
      await say(`You have ${String(state.titles.length)} titles. The first three are shown above.`);
      finish();
      return;
    }

    await say(
      'I can look at your library, search for releases and grab them. Try "what do I have?" or ' +
        '"grab the first film".',
    );
    finish();
  };

  return {
    status,
    send: ({ body }: RouteInput<Routes['chat']['send']>, request: Request): Response => {
      const owner = ownerOf(request);
      const conversationId = body.conversationId ?? crypto.randomUUID();
      let conversation = conversations.get(conversationId);
      if (body.conversationId !== undefined) conversation = find(request, conversationId);
      conversation ??= { owner, entries: [], running: false };
      if (conversation.running) fail(409, 'A message of this conversation is still being answered');
      conversations.set(conversationId, conversation);
      conversation.running = true;
      const encoder = new TextEncoder();
      const current = conversation;
      const stream = new ReadableStream<Uint8Array>({
        start: async (controller) => {
          const send = (event: ChatEvent) => {
            try {
              controller.enqueue(encoder.encode(encodeChatEvent(event)));
            } catch {
              // The page left.
            }
          };
          try {
            await script(current, conversationId, body.message, send);
          } finally {
            current.running = false;
            try {
              controller.close();
            } catch {
              // Already closed.
            }
          }
        },
        cancel: () => {
          current.pending?.answer('cancelled');
        },
      });
      return new Response(stream, {
        headers: { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store' },
      });
    },
    get: ({ params }: RouteInput<Routes['chat']['get']>, request: Request): ChatConversation => {
      const { entries, running, pending } = find(request, params.conversationId);
      return {
        conversationId: params.conversationId,
        entries,
        running,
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
    },
    confirm: (
      { params, body }: RouteInput<Routes['chat']['confirm']>,
      request: Request,
    ): undefined => {
      const { pending } = find(request, params.conversationId);
      if (pending?.confirmId !== body.confirmId) fail(404, 'Nothing is waiting for that answer');
      pending?.answer(body.confirm ? 'accepted' : 'declined');
      return undefined;
    },
    remove: ({ params }: RouteInput<Routes['chat']['remove']>, request: Request): undefined => {
      const conversation = find(request, params.conversationId);
      conversation.pending?.answer('cancelled');
      conversations.delete(params.conversationId);
      return undefined;
    },
  };
};
