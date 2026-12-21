import type { FileSubtitles, LanguageCode, MediaFileId } from '@arrhub/contracts';
import { ApiError } from '@arrhub/contracts/client';
import { flushPromises, mount } from '@vue/test-utils';
import { describe, expect, it, vi } from 'vitest';
import { api } from '@/api';
import FindSubtitlesButton from './FindSubtitlesButton.vue';
import { subtitleSummary } from './subtitles';

const fileId = '00000000-0000-4000-8000-000000000001' as MediaFileId;
const none: FileSubtitles = { fileId, english: 'none', needed: true, sidecars: [] };
const saved: FileSubtitles = {
  fileId,
  english: 'beside',
  needed: false,
  sidecars: [
    {
      fileName: 'Movie (2020).en.srt',
      language: 'en' as LanguageCode,
      forced: false,
      hearingImpaired: false,
      playable: true,
    },
  ],
  search: {
    status: 'saved',
    at: '2026-12-21T10:00:00.000Z',
    attempts: 0,
    fileName: 'Movie (2020).en.srt',
  },
};

describe('FindSubtitlesButton', () => {
  it('searches for the file and hands on what it found', async () => {
    let answer: (value: FileSubtitles) => void = () => undefined;
    const find = vi
      .spyOn(api.subtitles, 'find')
      .mockReturnValue(new Promise((resolve) => (answer = resolve)));
    const wrapper = mount(FindSubtitlesButton, {
      props: { fileId, subtitles: none, enabled: true },
    });
    expect(wrapper.get('[role=status]').text()).toBe('Needs English subtitles');

    await wrapper.get('button').trigger('click');
    expect(find).toHaveBeenCalledWith({ params: { fileId } });
    expect(wrapper.get('button').text()).toBe('Finding subtitles');
    expect(wrapper.get('button').attributes('disabled')).toBeDefined();

    answer(saved);
    await flushPromises();
    expect(wrapper.emitted('found')).toEqual([[saved]]);
    expect(wrapper.get('button').text()).toBe('Find subtitles');

    // The parent passes the answer back down.
    await wrapper.setProps({ subtitles: saved });
    expect(wrapper.get('[role=status]').text()).toBe(
      'English subtitles saved: Movie (2020).en.srt',
    );
  });

  it("shows the server's reason when the search is refused", async () => {
    vi.spyOn(api.subtitles, 'find').mockRejectedValue(
      new ApiError({
        type: 'about:blank',
        title: 'Subtitles need an OpenSubtitles key',
        status: 503,
      }),
    );
    const wrapper = mount(FindSubtitlesButton, {
      props: { fileId, subtitles: none, enabled: true },
    });
    await wrapper.get('button').trigger('click');
    await flushPromises();
    const status = wrapper.get('[role=status]');
    expect(status.text()).toBe('Subtitles need an OpenSubtitles key');
    expect(status.classes()).toContain('text-destructive');
    expect(wrapper.emitted('found')).toBeUndefined();
  });

  it('is greyed out without a key, and says why', () => {
    const find = vi.spyOn(api.subtitles, 'find');
    const wrapper = mount(FindSubtitlesButton, {
      props: {
        fileId,
        subtitles: none,
        enabled: false,
        disabledReason: 'Subtitles need an OpenSubtitles key',
      },
    });
    const button = wrapper.get('button');
    expect(button.attributes('disabled')).toBeDefined();
    expect(button.attributes('title')).toBe('Subtitles need an OpenSubtitles key');
    expect(find).not.toHaveBeenCalled();
  });
});

describe('subtitleSummary', () => {
  it('says when it looks again after finding nothing', () => {
    expect(
      subtitleSummary({
        ...none,
        search: {
          status: 'not_found',
          at: '2026-12-21T10:00:00.000Z',
          attempts: 1,
          nextAttemptAt: '2026-12-22T10:00:00.000Z',
        },
      }),
    ).toMatch(/^No English subtitles found yet\. ArrHub looks again on /);
    expect(subtitleSummary({ ...none, needed: false })).toBeUndefined();
    expect(subtitleSummary({ ...none, english: 'inside', needed: false })).toBe(
      'English subtitles in the file',
    );
  });
});
