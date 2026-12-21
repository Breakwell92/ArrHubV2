import { describe, expect, it } from 'vitest';
import { videoArguments, videoKey } from './video.js';

const after = (args: readonly string[], flag: string) =>
  args.flatMap((arg, index) => (arg === flag ? [args[index + 1]] : []));

describe('the test video', () => {
  it('has one English audio track and no subtitles by default', () => {
    const args = videoArguments('out.mkv', {}, 'out.mkv.srt');
    expect(after(args, '-map')).toEqual(['0:v', '1:a']);
    expect(after(args, '-metadata:s:a:0')).toEqual(['language=eng']);
    expect(args).not.toContain('out.mkv.srt');
    expect(args).not.toContain('-c:s');
    expect(args.at(-1)).toBe('out.mkv');
  });

  it('tags each audio and subtitle track with its language', () => {
    const args = videoArguments('out.mkv', { audio: ['jpn', 'eng'], subtitles: ['eng'] }, 's.srt');
    expect(after(args, '-map')).toEqual(['0:v', '1:a', '2:a', '3:s']);
    expect(after(args, '-i').filter((input) => input?.startsWith('sine'))).toHaveLength(2);
    expect(after(args, '-i')).toContain('s.srt');
    expect(after(args, '-metadata:s:a:0')).toEqual(['language=jpn']);
    expect(after(args, '-metadata:s:a:1')).toEqual(['language=eng']);
    expect(after(args, '-metadata:s:s:0')).toEqual(['language=eng']);
    expect(after(args, '-c:s')).toEqual(['srt']);
  });

  it('refuses a video without audio', () => {
    expect(() => videoArguments('out.mkv', { audio: [] }, 's.srt')).toThrow(/audio/);
  });

  it('keys videos by their tracks', () => {
    expect(videoKey()).toBe(videoKey({ audio: ['eng'], subtitles: [] }));
    expect(videoKey({ audio: ['jpn'], subtitles: ['eng'] })).not.toBe(videoKey({ audio: ['jpn'] }));
  });
});
