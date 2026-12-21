import type { ChatEvent, ChatStatus } from '@arrhub/contracts';
import { ApiError } from '@arrhub/contracts/client';
import { useLocalStorage } from '@vueuse/core';
import { defineStore } from 'pinia';
import { computed, shallowRef } from 'vue';
import { api } from '@/api';
import { sendChatMessage } from './chat-stream';
import {
  applyEvent,
  type ChatItem,
  fromConversation,
  keepAnswered,
  noticeItem,
  openConfirm,
  userItem,
} from './transcript';

/** How often to look again at a turn that runs on the server without this page's stream. */
const pollMs = 1500;

const messageOf = (error: unknown): string => {
  if (error instanceof ApiError) return error.message;
  return 'The server could not be reached. Check the connection and try again.';
};

/**
 * The AI chat: one conversation for this device, kept by the server. The panel on a phone and the
 * side panel on a desktop share it, so a turn goes on while either is closed.
 *
 * Only what the user types goes up. Nothing the page looked up, such as a title's name next to its
 * id, is ever added to a message.
 */
export const useChatStore = defineStore('chat', () => {
  /** Kept, so a reload asks the server for the same conversation. */
  const conversationId = useLocalStorage<string | null>('arrhub.chat-conversation', null);
  const items = shallowRef<ChatItem[]>([]);
  const status = shallowRef<ChatStatus>();
  /** A turn of this page's own stream is running. */
  const streaming = shallowRef(false);
  /** A turn is running on the server, found on loading the conversation, with no stream here. */
  const runningElsewhere = shallowRef(false);
  const answering = shallowRef(false);

  let stream: AbortController | undefined;
  let pollTimer: ReturnType<typeof setTimeout> | undefined;

  const running = computed(() => streaming.value || runningElsewhere.value);
  const pendingConfirm = computed(() => openConfirm(items.value));
  const available = computed(() => status.value?.available !== false);

  const loadStatus = async () => {
    try {
      status.value = await api.chat.status();
    } catch {
      // Unknown: let the user try, and the answer will say.
      status.value = undefined;
    }
  };

  const stopPolling = () => {
    clearTimeout(pollTimer);
    pollTimer = undefined;
  };

  /** Whether an answer about conversation `id` is out of date: a message was sent meanwhile. */
  const outdated = (id: string) => streaming.value || conversationId.value !== id;

  /** Loads the conversation the server kept. Does nothing while this page streams a turn. */
  const restore = async (): Promise<void> => {
    stopPolling();
    const id = conversationId.value;
    if (streaming.value || id === null) return;
    try {
      const conversation = await api.chat.get({ params: { conversationId: id } });
      // A message sent while this was on its way wins.
      if (outdated(id)) return;
      items.value = keepAnswered(items.value, fromConversation(conversation));
      runningElsewhere.value = conversation.running;
      if (conversation.running) pollTimer = setTimeout(() => void restore(), pollMs);
    } catch (error) {
      if (outdated(id)) return;
      if (error instanceof ApiError && error.status === 404) {
        // Forgotten, such as after the server restarted.
        conversationId.value = null;
        items.value = [];
      }
      runningElsewhere.value = false;
    }
  };

  /** Loads the status and the conversation. The panel calls it as it opens. */
  const open = async () => {
    await Promise.all([loadStatus(), restore()]);
  };

  const apply = (event: ChatEvent) => {
    if (event.type === 'start') conversationId.value = event.conversationId;
    if (event.type === 'unavailable') {
      status.value = { available: false, reason: event.reason };
    }
    items.value = applyEvent(items.value, event);
  };

  /** Sends what the user typed, and follows the answer. False if it couldn't be sent now. */
  const send = async (typed: string): Promise<boolean> => {
    const message = typed.trim();
    if (message === '' || running.value) return false;
    stopPolling();
    const controller = new AbortController();
    stream = controller;
    streaming.value = true;
    items.value = [...items.value, userItem(message)];
    const id = conversationId.value;
    try {
      for await (const event of sendChatMessage(
        { message, ...(id !== null && { conversationId: id }) },
        controller.signal,
      )) {
        if (stream !== controller) break;
        apply(event);
      }
    } catch (error) {
      if (stream === controller && !controller.signal.aborted) {
        if (error instanceof ApiError && error.status === 404 && id !== null) {
          // The server forgot it. Start again, keeping what is on screen.
          conversationId.value = null;
          items.value = [...items.value, noticeItem('error', 'That conversation was forgotten.')];
        } else {
          items.value = [...items.value, noticeItem('error', messageOf(error))];
        }
      }
    } finally {
      if (stream === controller) {
        stream = undefined;
        streaming.value = false;
      }
    }
    return true;
  };

  /** Stops the running turn. Closing the stream stops it on the server too. */
  const stop = () => {
    if (stream) {
      stream.abort();
      stream = undefined;
      streaming.value = false;
      items.value = applyEvent(items.value, { type: 'done', reason: 'stopped' });
    }
  };

  /** Answers the waiting confirmation. */
  const answer = async (confirmId: string, confirm: boolean) => {
    const id = conversationId.value;
    if (id === null || answering.value) return;
    answering.value = true;
    try {
      await api.chat.confirm({ params: { conversationId: id }, body: { confirmId, confirm } });
      // With a stream, confirm_closed comes on it. Without one, the server is asked again.
      if (!streaming.value) {
        items.value = applyEvent(items.value, {
          type: 'confirm_closed',
          confirmId,
          outcome: confirm ? 'accepted' : 'declined',
        });
        await restore();
      }
    } catch (error) {
      items.value = [...items.value, noticeItem('error', messageOf(error))];
      if (!streaming.value) await restore();
    } finally {
      answering.value = false;
    }
  };

  /** Forgets this conversation, here and on the server, and stops its turn. */
  const startNew = async () => {
    const id = conversationId.value;
    stream?.abort();
    stream = undefined;
    streaming.value = false;
    stopPolling();
    runningElsewhere.value = false;
    conversationId.value = null;
    items.value = [];
    if (id !== null)
      await api.chat.remove({ params: { conversationId: id } }).catch(() => undefined);
  };

  return {
    conversationId,
    items,
    status,
    available,
    running,
    streaming,
    answering,
    pendingConfirm,
    open,
    restore,
    send,
    stop,
    answer,
    startNew,
  };
});
