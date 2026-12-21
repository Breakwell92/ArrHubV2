import type { ChatConfirmOutcome, ChatConversation, ChatEvent } from '@arrhub/contracts';

/*
 * What the panel shows, built from the events of a stream as they come, or from a conversation the
 * server kept, after a reload. Each function returns a new list, so a shallowRef holds it.
 */

export interface UserItem {
  kind: 'user';
  id: string;
  text: string;
}

export interface AssistantItem {
  kind: 'assistant';
  id: string;
  text: string;
}

export interface ToolItem {
  kind: 'tool';
  id: string;
  callId: string;
  tool: string;
  /** Running until its result comes. */
  result?: { isError: boolean; content: string };
}

export interface ConfirmItem {
  kind: 'confirm';
  id: string;
  confirmId: string;
  callId: string;
  tool: string;
  message: string;
  expiresAt: string;
  /** Set once it is answered, or runs out. */
  outcome?: ChatConfirmOutcome;
}

export interface NoticeItem {
  kind: 'notice';
  id: string;
  tone: 'error' | 'unavailable' | 'info';
  text: string;
}

export type ChatItem = UserItem | AssistantItem | ToolItem | ConfirmItem | NoticeItem;

let counter = 0;
const nextId = () => {
  counter += 1;
  return `chat-item-${String(counter)}`;
};

export const userItem = (text: string): UserItem => ({ kind: 'user', id: nextId(), text });

export const noticeItem = (tone: NoticeItem['tone'], text: string): NoticeItem => ({
  kind: 'notice',
  id: nextId(),
  tone,
  text,
});

const replace = <T extends ChatItem>(
  items: readonly ChatItem[],
  find: (item: ChatItem) => item is T,
  change: (item: T) => T,
): ChatItem[] => {
  // The latest one, as a call id could in theory come back in a later turn.
  const index = items.findLastIndex(find);
  if (index === -1) return [...items];
  const next = [...items];
  next[index] = change(items[index] as T);
  return next;
};

const isTool =
  (callId: string) =>
  (item: ChatItem): item is ToolItem =>
    item.kind === 'tool' && item.callId === callId;

const isConfirm =
  (confirmId: string) =>
  (item: ChatItem): item is ConfirmItem =>
    item.kind === 'confirm' && item.confirmId === confirmId;

const doneNotices: Partial<Record<Extract<ChatEvent, { type: 'done' }>['reason'], string>> = {
  round_limit: 'The AI kept calling tools, so it was stopped. Its last calls were not run.',
  stopped: 'Stopped.',
};

/** The list after one event of a stream. */
export const applyEvent = (items: readonly ChatItem[], event: ChatEvent): ChatItem[] => {
  switch (event.type) {
    case 'text': {
      const last = items.at(-1);
      if (last?.kind === 'assistant') {
        return [...items.slice(0, -1), { ...last, text: last.text + event.text }];
      }
      return [...items, { kind: 'assistant', id: nextId(), text: event.text }];
    }
    case 'tool_call':
      return [...items, { kind: 'tool', id: nextId(), callId: event.callId, tool: event.tool }];
    case 'tool_result': {
      const result = { isError: event.isError, content: event.content };
      if (!items.some(isTool(event.callId))) {
        return [
          ...items,
          { kind: 'tool', id: nextId(), callId: event.callId, tool: event.tool, result },
        ];
      }
      return replace(items, isTool(event.callId), (item) => ({ ...item, result }));
    }
    case 'confirm':
      return [
        ...items,
        {
          kind: 'confirm',
          id: nextId(),
          confirmId: event.confirmId,
          callId: event.callId,
          tool: event.tool,
          message: event.message,
          expiresAt: event.expiresAt,
        },
      ];
    case 'confirm_closed':
      return replace(items, isConfirm(event.confirmId), (item) => ({
        ...item,
        outcome: event.outcome,
      }));
    case 'unavailable':
      return [...items, noticeItem('unavailable', event.reason)];
    case 'error':
      return [...items, noticeItem('error', event.message)];
    case 'done': {
      const notice = doneNotices[event.reason];
      return notice === undefined ? [...items] : [...items, noticeItem('info', notice)];
    }
    case 'start':
      return [...items];
  }
};

/** The list for a conversation the server kept, such as after a reload. */
export const fromConversation = (conversation: ChatConversation): ChatItem[] => {
  let items: ChatItem[] = [];
  for (const entry of conversation.entries) {
    if (entry.role === 'user') {
      items.push(userItem(entry.text));
    } else if (entry.role === 'assistant') {
      if (entry.text !== '') items.push({ kind: 'assistant', id: nextId(), text: entry.text });
      for (const call of entry.toolCalls) {
        items.push({ kind: 'tool', id: nextId(), callId: call.callId, tool: call.tool });
      }
    } else {
      items = applyEvent(items, { type: 'tool_result', ...entry });
    }
  }
  const pending = conversation.pendingConfirm;
  if (pending) items = applyEvent(items, { type: 'confirm', ...pending });
  return items;
};

/**
 * The server keeps only a confirmation that still waits. After loading the conversation again,
 * this puts back the answered ones the page already showed, each after its tool.
 */
export const keepAnswered = (shown: readonly ChatItem[], loaded: ChatItem[]): ChatItem[] => {
  const next = [...loaded];
  for (const item of shown) {
    if (item.kind !== 'confirm' || item.outcome === undefined) continue;
    if (next.some((one) => one.kind === 'confirm' && one.confirmId === item.confirmId)) continue;
    const at = next.findLastIndex(isTool(item.callId));
    if (at !== -1) next.splice(at + 1, 0, item);
  }
  return next;
};

/** The confirmation still waiting for an answer, if any. */
export const openConfirm = (items: readonly ChatItem[]): ConfirmItem | undefined =>
  items.findLast(
    (item): item is ConfirmItem => item.kind === 'confirm' && item.outcome === undefined,
  );
