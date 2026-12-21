import { describe, expect, it } from 'vitest';
import { aiPrompt } from './prompt.js';

describe('aiPrompt', () => {
  it('lays out the parts, with file names but no folders', () => {
    expect(
      aiPrompt({
        task: 'Pick the release with a French dub.',
        releaseNames: ['Film.2020.MULTi.1080p-GRP', 'Film.2020.1080p-OTHER'],
        files: [{ name: 'D:\\Downloads\\Film\\film.mkv', sizeBytes: 1000 }, { name: 'film.srt' }],
        userText: 'French please',
      }),
    ).toBe(
      [
        'Pick the release with a French dub.',
        'Release names:\n- Film.2020.MULTi.1080p-GRP\n- Film.2020.1080p-OTHER',
        'Files:\n- film.mkv (1000 bytes)\n- film.srt',
        'The user wrote:\nFrench please',
      ].join('\n\n'),
    );
  });
});
