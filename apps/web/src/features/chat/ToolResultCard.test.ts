import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { api } from '@/api';
import { useTestApp, waitFor } from '../../../mock/test-app';
import { forgetCandidateNames } from './candidate-names';
import ToolResultCard from './ToolResultCard.vue';

// For the mock server only: this test mounts the card by itself.
useTestApp();

let unmount: () => void = () => undefined;
beforeEach(() => {
  forgetCandidateNames();
});
afterEach(() => {
  unmount();
});

it("shows each handle's name for the screen, and says when one is gone", async () => {
  const { candidates } = await api.discovery.findCandidates({
    body: { query: 'e', mediaType: 'film', limit: 1 },
  });
  const found = candidates[0];
  if (!found) throw new Error('The mock found no film');
  const detail = await api.discovery.candidate({ params: { handle: found.handle } });
  const gone = 'cand_0000000000000000gone';

  const wrapper = mount(ToolResultCard, {
    props: {
      turnRunning: false,
      item: {
        kind: 'tool',
        id: 'one',
        callId: 'c1',
        tool: 'find_title',
        result: {
          isError: false,
          content: JSON.stringify({
            anime: [],
            candidates: [found, { handle: gone, mediaType: 'film', state: 'new' }],
            notes: [],
          }),
        },
      },
    },
    attachTo: document.body,
  });
  unmount = () => {
    wrapper.unmount();
  };
  await flushPromises();

  const names = await waitFor(() => {
    const shown = wrapper.findAll('[data-testid="candidate-name"]');
    return shown.length === 2 ? shown.map((one) => one.text()) : undefined;
  });
  const year = detail.year === undefined ? '' : ` (${String(detail.year)})`;
  expect(names).toEqual([`${detail.title}${year}`, 'No longer known']);
  expect(wrapper.find(`[data-handle="${found.handle}"]`).text()).toContain(found.handle);
});
