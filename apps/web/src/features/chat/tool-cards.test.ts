import { describe, expect, it } from 'vitest';
import { toolLabel, toolView } from './tool-cards';

describe('toolView', () => {
  it("reads search_releases' shortlist, with the pick and a verdict for the badge", () => {
    const { card } = toolView(
      JSON.stringify({
        searchId: 's1',
        titleId: 't1',
        done: true,
        pick: { id: 'r2', by: 'rules', why: 'Best' },
        shortlist: [
          { id: 'r1', name: 'Film.2024.720p', score: 3, meets: true, why: [] },
          {
            id: 'r2',
            name: 'Film.2024.1080p.DUAL',
            score: 9,
            meets: true,
            quality: 'WEBDL-1080p',
            gb: 4.2,
            seeds: 40,
            match: 'match',
            lang: { audio: ['en', 'ja'], subs: ['en'], conf: 0.94, stage: 'file_list', why: [] },
            why: [],
          },
        ],
        rejected: { total: 0, items: [] },
      }),
    );
    expect(card.type).toBe('releases');
    if (card.type !== 'releases') return;
    expect(card.releases[0]).toEqual({ id: 'r1', name: 'Film.2024.720p', picked: false });
    expect(card.releases[1]).toMatchObject({
      id: 'r2',
      picked: true,
      quality: 'WEBDL-1080p',
      gb: 4.2,
      seeds: 40,
      match: 'match',
      verdict: { audioLanguages: ['en', 'ja'], subtitleLanguages: ['en'], confidence: 0.94 },
    });
  });

  it("reads the mock's releases, which have only a language match", () => {
    const { card } = toolView(
      JSON.stringify({
        searchId: 'mock-search',
        pick: { releaseId: 'mock-release-1', name: 'X', reason: 'Best' },
        releases: [{ releaseId: 'mock-release-1', name: 'X', language: 'match' }],
      }),
    );
    expect(card).toEqual({
      type: 'releases',
      releases: [{ id: 'mock-release-1', name: 'X', picked: true, match: 'match' }],
    });
  });

  it('reads library titles by id, from get_library or the mock', () => {
    expect(
      toolView(
        JSON.stringify({
          total: 5,
          page: 1,
          items: [{ id: 't1', type: 'anime', status: 'wanted', name: 'Frieren', lang: {} }],
        }),
      ).card,
    ).toEqual({
      type: 'titles',
      total: 5,
      titles: [{ titleId: 't1', mediaType: 'anime', status: 'wanted', name: 'Frieren' }],
    });
    expect(
      toolView(JSON.stringify({ total: 1, titles: [{ titleId: 't2', mediaType: 'film' }] })).card,
    ).toEqual({ type: 'titles', total: 1, titles: [{ titleId: 't2', mediaType: 'film' }] });
  });

  it('reads a grab and an add', () => {
    expect(toolView(JSON.stringify({ grabbed: true, name: 'X.1080p' })).card).toEqual({
      type: 'grabbed',
      name: 'X.1080p',
    });
    expect(
      toolView(JSON.stringify({ added: true, titleId: 't3', type: 'film', status: 'wanted' })).card,
    ).toEqual({ type: 'added', title: { titleId: 't3', mediaType: 'film', status: 'wanted' } });
  });

  it('keeps a sentence, such as a refusal, as text', () => {
    expect(toolView('The user did not confirm, so nothing changed.').card).toEqual({
      type: 'text',
      text: 'The user did not confirm, so nothing changed.',
    });
    expect(toolView('{"something":"else"}').card.type).toBe('text');
  });

  it('finds candidate handles, once each', () => {
    const { handles } = toolView(
      JSON.stringify({
        added: false,
        why: ['cand_ab12 is already there', 'cand_CD-34 too', 'cand_ab12'],
      }),
    );
    expect(handles).toEqual(['cand_ab12', 'cand_CD-34']);
  });
});

it('names the tools it knows, and any other plainly', () => {
  expect(toolLabel('grab_release')).toBe('Grabbing a release');
  expect(toolLabel('new_tool')).toBe('Using new_tool');
});

describe('find_title', () => {
  it('reads anime by name and films as handles, leaving no loose chips', () => {
    const view = toolView(
      JSON.stringify({
        anime: [{ anilistId: '154587', name: 'Frieren', year: 2023, format: 'tv', state: 'new' }],
        candidates: [
          { handle: 'cand_abcdefghijklmnop', mediaType: 'film', state: 'new' },
          { handle: 'cand_qrstuvwxyz012345', mediaType: 'series', state: 'owned', titleId: 't1' },
        ],
        notes: ['Ask the user which one they mean'],
      }),
    );
    expect(view.card).toEqual({
      type: 'found',
      anime: [{ anilistId: '154587', name: 'Frieren', year: 2023, format: 'tv', state: 'new' }],
      candidates: [
        { handle: 'cand_abcdefghijklmnop', mediaType: 'film', state: 'new' },
        { handle: 'cand_qrstuvwxyz012345', mediaType: 'series', state: 'owned', titleId: 't1' },
      ],
      notes: ['Ask the user which one they mean'],
    });
    expect(view.handles).toEqual([]);
  });
});
