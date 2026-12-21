import type { MediaInfo } from '@arrhub/contracts';
import { describe, expect, it } from 'vitest';
import {
  copyFileName,
  CopyRefusedError,
  copySize,
  estimateCopyBytes,
  planCopy,
} from './command.js';

const film: MediaInfo = {
  container: 'mkv',
  durationSeconds: 7200,
  video: { codec: 'hevc', width: 3840, height: 2160 },
  audio: [
    { index: 1, codec: 'truehd', channels: 8 },
    { index: 2, codec: 'ac3', channels: 6 },
  ],
  subtitles: [
    { index: 3, codec: 'subrip' },
    { index: 4, codec: 'hdmv_pgs_subtitle' },
    { index: 5, codec: 'eia_608' },
  ],
};

const plan = (options: Parameters<typeof planCopy>[0]['options'], info = film) =>
  planCopy({ source: '/media/Film.mkv', output: '/data/cache/copies/a.part', info, options });

describe('planCopy', () => {
  it('builds the whole command for a 720p copy with one audio track', () => {
    const { args, subtitles, width, height } = plan({ height: 720, audioTrack: 2 });
    expect({ subtitles, width, height }).toEqual({ subtitles: 'none', width: 1280, height: 720 });
    expect(args).toEqual([
      ...['-hide_banner', '-nostdin', '-nostats', '-v', 'error', '-progress', 'pipe:1', '-y'],
      ...['-i', 'file:/media/Film.mkv'],
      ...['-map', '0:V:0', '-vf', 'scale=1280:720', '-map', '0:2'],
      ...['-c:v', 'libx264', '-preset', 'veryfast', '-crf', '23', '-pix_fmt', 'yuv420p'],
      ...['-c:a', 'aac', '-b:a', '160k', '-ac', '2'],
      ...['-movflags', '+faststart', '-f', 'mp4', 'file:/data/cache/copies/a.part'],
    ]);
  });

  it('keeps text subtitles as a mov_text track', () => {
    const { args, subtitles } = plan({ height: 1080, audioTrack: 1, subtitleTrack: 3 });
    expect(subtitles).toBe('track');
    expect(args.join(' ')).toContain('-map 0:V:0 -vf scale=1920:1080 -map 0:1 -map 0:3');
    expect(args.join(' ')).toContain('-c:s mov_text');
  });

  it('burns picture subtitles in at full size, then scales', () => {
    const { args, subtitles } = plan({ height: 720, audioTrack: 1, subtitleTrack: 4 });
    expect(subtitles).toBe('burned');
    expect(args).toContain('[0:V:0][0:4]overlay,scale=1280:720[video]');
    expect(args.join(' ')).toContain('-map [video] -map 0:1 -c:v');
    expect(args).not.toContain('-c:s');
    expect(args).not.toContain('-vf');
  });

  it('never writes anything but the output', () => {
    const { args } = plan({ height: 720, audioTrack: 1, subtitleTrack: 3 });
    expect(args.at(-1)).toBe('file:/data/cache/copies/a.part');
    expect(args.filter((arg) => arg.includes('/media/Film.mkv'))).toEqual(['file:/media/Film.mkv']);
    expect(args.indexOf('-i')).toBe(args.indexOf('file:/media/Film.mkv') - 1);
  });

  it('refuses what it cannot do, with a message to show', () => {
    expect(() => plan({ height: 720, audioTrack: 9 })).toThrow(
      new CopyRefusedError('The file has no audio track 9'),
    );
    expect(() => plan({ height: 720, audioTrack: 1, subtitleTrack: 1 })).toThrow(
      'The file has no subtitle track 1',
    );
    expect(() => plan({ height: 720, audioTrack: 1, subtitleTrack: 5 })).toThrow(
      "eia_608 subtitles can't go into a phone copy",
    );
    const audioOnly: MediaInfo = {
      container: film.container,
      durationSeconds: film.durationSeconds,
      audio: film.audio,
      subtitles: film.subtitles,
    };
    expect(() => plan({ height: 720, audioTrack: 1 }, audioOnly)).toThrow(CopyRefusedError);
  });

  it('leaves out the scale when the picture already fits', () => {
    const small = { ...film, video: { codec: 'h264', width: 1280, height: 534 } };
    const { args, height } = plan({ height: 1080, audioTrack: 1 }, small);
    expect(height).toBe(534);
    expect(args).not.toContain('-vf');
  });
});

describe('copySize', () => {
  it('scales down to fit the box, keeping the shape', () => {
    expect(copySize({ width: 3840, height: 2160 }, 1080)).toEqual({ width: 1920, height: 1080 });
    // A wide film is limited by its width.
    expect(copySize({ width: 3840, height: 1606 }, 720)).toEqual({ width: 1280, height: 534 });
    // Upright video, as from a phone.
    expect(copySize({ width: 1080, height: 1920 }, 720)).toEqual({ width: 404, height: 720 });
  });

  it('never scales up, and keeps sizes even', () => {
    expect(copySize({ width: 640, height: 480 }, 1080)).toEqual({ width: 640, height: 480 });
    expect(copySize({ width: 853, height: 481 }, 720)).toEqual({ width: 852, height: 480 });
  });
});

describe('estimateCopyBytes', () => {
  it('grows with the running time and the picture size', () => {
    const hd = estimateCopyBytes(film, 720);
    // Two hours at 2.5 Mbit/s and 160 kbit/s, and a little for the container.
    expect(hd).toBe(Math.round(((7200 * 2_660_000) / 8) * 1.02));
    expect(estimateCopyBytes(film, 1080)).toBeGreaterThan(hd);
    expect(estimateCopyBytes({ ...film, durationSeconds: 3600 }, 720)).toBeCloseTo(hd / 2, -1);
    const small = { ...film, video: { codec: 'h264', width: 640, height: 360 } };
    expect(estimateCopyBytes(small, 720)).toBeLessThan(hd / 3);
  });

  it('is nothing for a file with no running time', () => {
    expect(estimateCopyBytes({ ...film, durationSeconds: 0 }, 1080)).toBe(0);
  });
});

describe('copyFileName', () => {
  it('names the copy after the original', () => {
    expect(copyFileName('Heat (1995).mkv', 720)).toBe('Heat (1995) (720p).mp4');
    expect(copyFileName('No extension', 1080)).toBe('No extension (1080p).mp4');
  });
});
