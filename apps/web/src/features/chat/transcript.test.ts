import type { ChatEvent } from '@arrhub/contracts';
import { describe, expect, it } from 'vitest';
import { applyEvent, type ChatItem, fromConversation, openConfirm, userItem } from './transcript';

const play = (events: ChatEvent[], start: ChatItem[] = []) => events.reduce(applyEvent, start);
// The ids are only for Vue's keys.
const shape = (items: ChatItem[]) =>
  items.map((item) => Object.fromEntries(Object.entries(item).filter(([key]) => key !== 'id')));

const expiresAt = '2026-12-21T10:00:00.000Z';

describe('applyEvent', () => {
  it('appends pieces of text to the answer, and starts a new one after a tool', () => {
    const items = play([
      { type: 'start', conversationId: '0c4c7d2e-5d1a-4c0e-9c39-6c3f7d1d7a11' },
      { type: 'text', text: 'Let me ' },
      { type: 'text', text: 'look.' },
      { type: 'tool_call', callId: 'c1', tool: 'get_library', input: {} },
      { type: 'tool_result', callId: 'c1', tool: 'get_library', isError: false, content: '{}' },
      { type: 'text', text: 'Done.' },
      { type: 'done', reason: 'answered' },
    ]);
    expect(shape(items)).toEqual([
      { kind: 'assistant', text: 'Let me look.' },
      {
        kind: 'tool',
        callId: 'c1',
        tool: 'get_library',
        result: { isError: false, content: '{}' },
      },
      { kind: 'assistant', text: 'Done.' },
    ]);
  });

  it('closes a confirmation with its outcome', () => {
    const asked = play([
      {
        type: 'confirm',
        confirmId: 'k1',
        callId: 'c2',
        tool: 'grab_release',
        message: 'Grab it?',
        expiresAt,
      },
    ]);
    expect(openConfirm(asked)?.confirmId).toBe('k1');
    const answered = applyEvent(asked, {
      type: 'confirm_closed',
      confirmId: 'k1',
      outcome: 'declined',
    });
    expect(openConfirm(answered)).toBeUndefined();
    expect(answered[0]).toMatchObject({ kind: 'confirm', outcome: 'declined' });
  });

  it('says why a turn ended badly', () => {
    const items = play([
      { type: 'unavailable', reason: 'No AI is set up' },
      { type: 'error', message: 'It broke' },
      { type: 'done', reason: 'round_limit' },
    ]);
    expect(shape(items)).toEqual([
      { kind: 'notice', tone: 'unavailable', text: 'No AI is set up' },
      { kind: 'notice', tone: 'error', text: 'It broke' },
      {
        kind: 'notice',
        tone: 'info',
        text: 'The AI kept calling tools, so it was stopped. Its last calls were not run.',
      },
    ]);
  });

  it('never changes the list it was given', () => {
    const before = [userItem('hi')];
    const after = applyEvent(before, { type: 'text', text: 'Hello' });
    expect(before).toHaveLength(1);
    expect(after).toHaveLength(2);
  });
});

describe('fromConversation', () => {
  it('rebuilds the panel, with a waiting confirmation', () => {
    const items = fromConversation({
      conversationId: '0c4c7d2e-5d1a-4c0e-9c39-6c3f7d1d7a11',
      running: true,
      entries: [
        { role: 'user', text: 'grab it' },
        {
          role: 'assistant',
          text: 'Searching.',
          toolCalls: [{ callId: 'c1', tool: 'search_releases', input: {} }],
        },
        { role: 'tool', callId: 'c1', tool: 'search_releases', isError: false, content: '{}' },
        {
          role: 'assistant',
          text: '',
          toolCalls: [{ callId: 'c2', tool: 'grab_release', input: {} }],
        },
      ],
      pendingConfirm: {
        confirmId: 'k1',
        callId: 'c2',
        tool: 'grab_release',
        message: 'Grab it?',
        expiresAt,
      },
    });
    expect(shape(items)).toEqual([
      { kind: 'user', text: 'grab it' },
      { kind: 'assistant', text: 'Searching.' },
      {
        kind: 'tool',
        callId: 'c1',
        tool: 'search_releases',
        result: { isError: false, content: '{}' },
      },
      { kind: 'tool', callId: 'c2', tool: 'grab_release' },
      {
        kind: 'confirm',
        confirmId: 'k1',
        callId: 'c2',
        tool: 'grab_release',
        message: 'Grab it?',
        expiresAt,
      },
    ]);
  });
});
