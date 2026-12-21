import { ffmpegSampler, HttpSpeechLanguageId } from '@arrhub/language';
import type { AudioSampler, FileProbe, SpeechLanguageId } from '@arrhub/language';
import { probeFile } from '@arrhub/media-files';
import type { FeatureContext } from '../../app/feature.js';
import { readConfig } from '../ai/settings.js';

/** For tests: a fake ffprobe, ffmpeg and speech model in place of the real ones. */
export interface FileCheckOptions {
  probe?: FileProbe;
  sampler?: AudioSampler;
  speech?: SpeechLanguageId;
}

export interface FileCheckTools {
  probe: FileProbe;
  sampler: AudioSampler;
  /** Read per check, so a changed address applies without a restart. Undefined is off. */
  speechModel: () => SpeechLanguageId | undefined;
}

/**
 * What stage 5 reads files with, for the check at import and the library scan. ffprobe is
 * ARRHUB_FFPROBE or the one on the PATH, and ffmpeg ARRHUB_FFMPEG. The speech check uses the address
 * saved in AI settings, or else ARRHUB_SPEECH_URL, and is off when neither is set.
 */
export const fileCheckTools = (
  { database, config }: Pick<FeatureContext, 'database' | 'config'>,
  options: FileCheckOptions = {},
): FileCheckTools => {
  const probeCommand = process.env.ARRHUB_FFPROBE ?? 'ffprobe';
  const probe: FileProbe = options.probe ?? ((path) => probeFile(path, { command: probeCommand }));
  const sampler =
    options.sampler ?? ffmpegSampler({ command: process.env.ARRHUB_FFMPEG ?? 'ffmpeg' });
  const apiKey = config.secrets.speech;
  // The address saved in AI settings wins over ARRHUB_SPEECH_URL. One client is kept for each
  // address.
  let cached: { url: string; model: SpeechLanguageId } | undefined;
  const speechModel = (): SpeechLanguageId | undefined => {
    if (options.speech) return options.speech;
    const url = readConfig(database).speechCheckUrl ?? config.speechUrl;
    if (url === undefined) return undefined;
    if (cached?.url !== url) {
      cached = {
        url,
        model: new HttpSpeechLanguageId({
          url,
          ...(config.speechModel !== undefined && { model: config.speechModel }),
          ...(apiKey !== undefined && { apiKey }),
        }),
      };
    }
    return cached.model;
  };
  return { probe, sampler, speechModel };
};
