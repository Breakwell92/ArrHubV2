import { IndexerIdSchema, PluginError } from '@arrhub/contracts';
import type {
  LanguageCode,
  LanguagePreference,
  LanguageStageContext,
  LanguageStageRelease,
  LanguageVerdict,
  MediaInfo,
  ReleaseId,
} from '@arrhub/contracts';
import { ProbeMissingError } from '@arrhub/media-files';
import { describe, expect, it } from 'vitest';
import { LanguagePipeline } from '../../pipeline/pipeline.js';
import { DownloadedFileStage } from './postcheck-stage.js';
import type { FileProbe, SpeechCheck } from './postcheck-stage.js';
import type { AudioSampler, SampleRequest } from './sample.js';
import type { SpeechLanguageId } from './speech.js';

const at = '2026-12-21T10:00:00.000Z';
const now = () => new Date(at);
const code = (value: string) => value as LanguageCode;

const release: LanguageStageRelease = {
  id: '0b5c3a52-8d0c-4c4e-9f0e-000000000001' as ReleaseId,
  parsed: {} as LanguageStageRelease['parsed'],
  releaseName: '[Group] Sintel (Dual Audio)',
  indexerId: IndexerIdSchema.parse('0b5c3a52-8d0c-4c4e-9f0e-3c6d3f2b1a01'),
  sizeBytes: 1,
  categories: [],
  attributes: {},
  createdAt: at,
};

const context = (
  downloadedFiles: string[],
  preference: LanguagePreference = 'english_preferred',
): LanguageStageContext => ({
  title: { mediaType: 'anime', title: 'Sintel' },
  preference,
  signals: [],
  findings: {},
  downloadedFiles,
});

const info = (audio: (string | undefined)[], subtitles: string[] = []): MediaInfo => ({
  container: 'mkv',
  durationSeconds: 1440,
  audio: audio.map((language, index) => ({
    index: index + 1,
    codec: 'aac',
    channels: 2,
    ...(language && { language: code(language) }),
  })),
  subtitles: subtitles.map((language, index) => ({
    index: 10 + index,
    codec: 'ass',
    language: code(language),
  })),
});

/** A fake ffprobe that returns the stream list given for each path. */
const probeOf =
  (files: Record<string, MediaInfo | Error>): FileProbe =>
  (path) => {
    const found = files[path];
    if (found === undefined) return Promise.reject(new Error(`no ${path}`));
    return found instanceof Error ? Promise.reject(found) : Promise.resolve(found);
  };

function speechOf(answers: (LanguageCode | undefined | Error)[]) {
  const requests: SampleRequest[] = [];
  const sampler: AudioSampler = (request) => {
    requests.push(request);
    return Promise.resolve({
      bytes: new Uint8Array([1]),
      fileName: 'sample.wav',
      mimeType: 'audio/wav',
    });
  };
  let asked = 0;
  const model: SpeechLanguageId = {
    identify: () => {
      const answer = answers[asked];
      asked += 1;
      return answer instanceof Error ? Promise.reject(answer) : Promise.resolve(answer);
    },
  };
  const check: SpeechCheck = { model, sampler };
  return { check, requests, asked: () => asked };
}

describe('DownloadedFileStage', () => {
  it('reads the tags of every downloaded file', async () => {
    const stage = new DownloadedFileStage({
      probe: probeOf({ '/d/01.mkv': info(['ja', 'en'], ['en']), '/d/02.mkv': info(['ja', 'en']) }),
      now,
    });
    const result = await stage.evaluate(release, context(['/d/01.mkv', '/d/02.mkv']));
    expect(result).toEqual({
      signal: {
        stage: 'downloaded_file_check',
        audioLanguages: ['ja', 'en'],
        subtitleLanguages: [],
        confidence: 0.95,
        reasons: ['the audio tracks of the downloaded file are tagged'],
        evidence: '01.mkv: audio ja, en; subtitles en\n02.mkv: audio ja, en; subtitles none',
        checkedAt: at,
      },
    });
  });

  it('says nothing before the download', async () => {
    const stage = new DownloadedFileStage({ probe: probeOf({}) });
    expect(await stage.evaluate(release, context([]))).toBeUndefined();
  });

  it('throws PluginError when no file can be read, such as without ffprobe', async () => {
    const stage = new DownloadedFileStage({
      probe: probeOf({ '/d/a.mkv': new ProbeMissingError('ffprobe was not found') }),
    });
    const failed = stage.evaluate(release, context(['/d/a.mkv']));
    await expect(failed).rejects.toBeInstanceOf(PluginError);
    await expect(failed).rejects.toThrow(
      "The downloaded files can't be read: ffprobe was not found",
    );
  });

  it('keeps going past a file it cannot read, less sure', async () => {
    const stage = new DownloadedFileStage({
      probe: probeOf({ '/d/01.mkv': info(['en']), '/d/02.mkv': new Error('bad') }),
    });
    const result = await stage.evaluate(release, context(['/d/01.mkv', '/d/02.mkv']));
    expect(result?.signal).toMatchObject({ audioLanguages: ['en'], confidence: 0.6 });
  });

  it('is off for untagged audio unless a speech check is set up', async () => {
    const stage = new DownloadedFileStage({ probe: probeOf({ '/d/a.mkv': info([undefined]) }) });
    expect(await stage.evaluate(release, context(['/d/a.mkv']))).toBeUndefined();
  });

  it('samples untagged audio from the first file that has some, and uses it for all', async () => {
    const speech = speechOf([code('en')]);
    const stage = new DownloadedFileStage({
      probe: probeOf({
        '/d/01.mkv': info(['ja']),
        '/d/02.mkv': info(['ja', undefined]),
        '/d/03.mkv': info(['ja', undefined]),
      }),
      speech: () => speech.check,
    });
    const result = await stage.evaluate(release, context(['/d/01.mkv', '/d/02.mkv', '/d/03.mkv']));
    expect(speech.requests).toEqual([
      { path: '/d/02.mkv', streamIndex: 2, startSeconds: 360, seconds: 30 },
    ]);
    // The first file has no second track, so English is only in two of three.
    expect(result?.signal).toMatchObject({ audioLanguages: ['ja'], confidence: 0.85 });
  });

  it('names the language of an und-only file from speech', async () => {
    const speech = speechOf([code('ja')]);
    const stage = new DownloadedFileStage({
      probe: probeOf({ '/d/a.mkv': info([undefined]) }),
      speech: () => speech.check,
    });
    const result = await stage.evaluate(release, context(['/d/a.mkv']));
    expect(result?.signal).toMatchObject({
      audioLanguages: ['ja'],
      confidence: 0.85,
      reasons: ['a speech model named the language of the untagged audio'],
    });
  });

  it('samples at most maxSamples tracks', async () => {
    const speech = speechOf([code('ja'), code('en')]);
    const stage = new DownloadedFileStage({
      probe: probeOf({ '/d/a.mkv': info([undefined, undefined, undefined]) }),
      speech: () => ({ ...speech.check, maxSamples: 2 }),
    });
    const result = await stage.evaluate(release, context(['/d/a.mkv']));
    expect(speech.asked()).toBe(2);
    expect(result?.signal).toMatchObject({ audioLanguages: ['ja', 'en'], confidence: 0.6 });
  });

  it('goes on with the tags when the speech model is down', async () => {
    const speech = speechOf([
      new PluginError('unreachable', 'The speech model could not be reached'),
    ]);
    const warnings: string[] = [];
    const stage = new DownloadedFileStage({
      probe: probeOf({ '/d/a.mkv': info(['ja', undefined, undefined]) }),
      speech: () => speech.check,
      log: { warn: (_details, message) => warnings.push(message) },
    });
    const result = await stage.evaluate(release, context(['/d/a.mkv']));
    expect(speech.asked()).toBe(1);
    expect(result?.signal).toMatchObject({ audioLanguages: ['ja'], confidence: 0.6 });
    expect(result?.signal?.reasons).toContain(
      'the speech check failed: The speech model could not be reached',
    );
    expect(warnings).toEqual(['the speech language check failed']);
  });

  it('notes a sample the model named no language for', async () => {
    const speech = speechOf([undefined]);
    const stage = new DownloadedFileStage({
      probe: probeOf({ '/d/a.mkv': info(['en', undefined]) }),
      speech: () => speech.check,
    });
    const result = await stage.evaluate(release, context(['/d/a.mkv']));
    expect(result?.signal?.reasons).toContain(
      'the speech model named no language for audio track 2',
    );
  });

  it('sends no sample when any language will do', async () => {
    const speech = speechOf([code('en')]);
    const stage = new DownloadedFileStage({
      probe: probeOf({ '/d/a.mkv': info(['ja', undefined]) }),
      speech: () => speech.check,
    });
    await stage.evaluate(release, context(['/d/a.mkv'], 'any'));
    expect(speech.asked()).toBe(0);
  });

  it('stops when aborted', async () => {
    const controller = new AbortController();
    controller.abort(new Error('stopped'));
    const stage = new DownloadedFileStage({ probe: probeOf({ '/d/a.mkv': info(['en']) }) });
    await expect(
      stage.evaluate(release, context(['/d/a.mkv']), { signal: controller.signal }),
    ).rejects.toThrow('stopped');
  });
});

describe('DownloadedFileStage in the pipeline', () => {
  const earlier: LanguageVerdict = {
    audioLanguages: [code('ja'), code('en')],
    subtitleLanguages: [code('en')],
    confidence: 0.9,
    decidingStage: 'release_name',
    reasons: ['Dual Audio in the name'],
    signals: [
      {
        stage: 'release_name',
        audioLanguages: [code('ja'), code('en')],
        subtitleLanguages: [code('en')],
        confidence: 0.9,
        reasons: ['Dual Audio in the name'],
        checkedAt: at,
      },
    ],
    checkedAt: at,
  };

  it('runs after a cached verdict, and decides it', async () => {
    const saved: LanguageVerdict[] = [];
    const pipeline = new LanguagePipeline({
      stages: [new DownloadedFileStage({ probe: probeOf({ '/d/a.mkv': info(['ja']) }), now })],
      store: { getVerdict: () => earlier, saveVerdict: (_id, verdict) => saved.push(verdict) > 0 },
      now,
    });
    const verdict = await pipeline.judge(release, {
      title: { mediaType: 'anime', title: 'Sintel' },
      preference: 'english_required',
      downloadedFiles: ['/d/a.mkv'],
    });
    expect(verdict).toMatchObject({
      audioLanguages: ['ja'],
      decidingStage: 'downloaded_file_check',
      confidence: 0.95,
    });
    expect(verdict?.reasons).toContain('release_name disagrees: audio ja, en');
    expect(saved).toEqual([verdict]);
  });

  it('keeps the cached verdict, uncached, when the files cannot be read', async () => {
    const saved: LanguageVerdict[] = [];
    const pipeline = new LanguagePipeline({
      stages: [new DownloadedFileStage({ probe: probeOf({}) })],
      store: { getVerdict: () => earlier, saveVerdict: (_id, verdict) => saved.push(verdict) > 0 },
    });
    const verdict = await pipeline.judge(release, {
      title: { mediaType: 'anime', title: 'Sintel' },
      preference: 'english_required',
      downloadedFiles: ['/d/a.mkv'],
    });
    expect(verdict).toBe(earlier);
    expect(saved).toEqual([]);
  });
});
