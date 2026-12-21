import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  describeSidecar,
  findSidecars,
  hasEnglishSidecar,
  saveSidecar,
  SidecarExistsError,
  sidecarName,
} from './sidecars.js';

let folder: string;
let video: string;
beforeEach(async () => {
  folder = await mkdtemp(join(tmpdir(), 'arrhub-sidecars-'));
  await mkdir(join(folder, 'Movie (2020)'));
  video = join(folder, 'Movie (2020)', 'Movie (2020).mkv');
  await writeFile(video, 'video');
});
afterEach(() => rm(folder, { recursive: true, force: true }));

describe('sidecarName', () => {
  it('names subtitles as Plex reads them', () => {
    expect(sidecarName(video)).toBe('Movie (2020).en.srt');
    expect(sidecarName(video, { hearingImpaired: true })).toBe('Movie (2020).en.sdh.srt');
    expect(sidecarName('/tv/Show - S01E02.mp4', { language: 'ja' })).toBe('Show - S01E02.ja.srt');
  });
});

describe('describeSidecar', () => {
  it('reads the language, forced and hearing-impaired parts of the name', () => {
    expect(describeSidecar(video, 'Movie (2020).en.forced.srt')).toMatchObject({
      language: 'en',
      forced: true,
      hearingImpaired: false,
      playable: true,
    });
    expect(describeSidecar(video, 'Movie (2020).English.SDH.srt')).toMatchObject({
      language: 'en',
      hearingImpaired: true,
    });
    expect(describeSidecar(video, 'movie (2020).eng.ass')).toMatchObject({
      language: 'en',
      playable: false,
    });
    expect(describeSidecar(video, 'Movie (2020).pt-br.vtt')?.language).toBe('pt-BR');
    expect(describeSidecar(video, 'Movie (2020).srt')?.language).toBeUndefined();
  });

  it("leaves out other videos' subtitles and files that aren't subtitles", () => {
    expect(describeSidecar(video, 'Movie (2020) - Extended.en.srt')).toBeUndefined();
    expect(describeSidecar(video, 'Movie (2020).nfo')).toBeUndefined();
    expect(describeSidecar(video, 'Other.en.srt')).toBeUndefined();
  });
});

describe('findSidecars', () => {
  it('lists the subtitles beside a video', async () => {
    for (const name of ['Movie (2020).en.srt', 'Movie (2020).fr.srt', 'poster.jpg']) {
      await writeFile(join(folder, 'Movie (2020)', name), '1');
    }
    const found = await findSidecars(video);
    expect(found.map(({ fileName }) => fileName)).toEqual([
      'Movie (2020).en.srt',
      'Movie (2020).fr.srt',
    ]);
    expect(hasEnglishSidecar(found)).toBe(true);
  });

  it('finds none in a folder that is gone', async () => {
    expect(await findSidecars(join(folder, 'gone', 'x.mkv'))).toEqual([]);
  });

  it("doesn't count forced English subtitles as English subtitles", () => {
    const forced = describeSidecar(video, 'Movie (2020).en.forced.srt');
    expect(hasEnglishSidecar(forced ? [forced] : [])).toBe(false);
  });
});

describe('saveSidecar', () => {
  it('saves beside the video, leaving no temporary file', async () => {
    const saved = await saveSidecar(video, new TextEncoder().encode('1\n'));
    expect(saved.fileName).toBe('Movie (2020).en.srt');
    expect(await readFile(saved.path, 'utf8')).toBe('1\n');
    expect((await readdir(join(folder, 'Movie (2020)'))).sort()).toEqual([
      'Movie (2020).en.srt',
      'Movie (2020).mkv',
    ]);
  });

  it('never replaces a subtitle that is there', async () => {
    await writeFile(join(folder, 'Movie (2020)', 'Movie (2020).EN.srt'), 'mine');
    await expect(saveSidecar(video, new Uint8Array([1]))).rejects.toBeInstanceOf(
      SidecarExistsError,
    );
    expect(await readFile(join(folder, 'Movie (2020)', 'Movie (2020).EN.srt'), 'utf8')).toBe(
      'mine',
    );
  });
});
