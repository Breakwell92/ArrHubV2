import { LanguageCodeSchema, PluginError } from '@arrhub/contracts';
import type { CallOptions, LanguageCode } from '@arrhub/contracts';
import { z } from 'zod';

/** A short audio sample, as a WAV file. */
export interface AudioSample {
  bytes: Uint8Array;
  /** Such as `sample.wav`. The endpoint reads the format from the name. */
  fileName: string;
  mimeType: string;
}

/**
 * Names the spoken language of an audio sample, such as a Whisper-style model. Undefined when it
 * answered but named no language it could be sure of. Throws `PluginError` when it can't be reached.
 */
export interface SpeechLanguageId {
  identify(sample: AudioSample, options?: CallOptions): Promise<LanguageCode | undefined>;
}

export interface HttpSpeechLanguageIdOptions {
  /**
   * The server's address, such as `http://glados:8000`. The request goes to
   * `v1/audio/transcriptions` under it.
   */
  url: string;
  /** `whisper-1` by default, the name OpenAI and most local Whisper servers answer to. */
  model?: string;
  /** Sent as a bearer token when given. */
  apiKey?: string;
  /** 60 seconds by default: a local model may need to load first. */
  timeoutMs?: number;
  fetch?: typeof fetch;
}

const TranscriptionSchema = z.looseObject({ language: z.string().optional() });

// Every two-letter ISO 639-1 code, so a name such as "english" can be turned back into its code.
const languageNames = (() => {
  const names = new Map<string, LanguageCode>();
  const display = new Intl.DisplayNames(['en'], { type: 'language', fallback: 'none' });
  const letters = 'abcdefghijklmnopqrstuvwxyz';
  for (const a of letters) {
    for (const b of letters) {
      const code = `${a}${b}`;
      const name = display.of(code);
      if (name) names.set(name.toLowerCase(), LanguageCodeSchema.parse(code));
    }
  }
  // Whisper's own names that differ from the standard ones.
  for (const [name, code] of [
    ['castilian', 'es'],
    ['flemish', 'nl'],
    ['haitian', 'ht'],
    ['letzeburgesch', 'lb'],
    ['moldavian', 'ro'],
    ['moldovan', 'ro'],
    ['myanmar', 'my'],
    ['pushto', 'ps'],
    ['sinhalese', 'si'],
    ['valencian', 'ca'],
    ['mandarin', 'zh'],
    ['cantonese', 'yue'],
  ] as const) {
    names.set(name, LanguageCodeSchema.parse(code));
  }
  return names;
})();
const knownCodes = new Set<string>(languageNames.values());

/**
 * The code for what a speech server says, such as `english` from OpenAI's Whisper or `en` from a
 * local server. Undefined for anything it doesn't know, or that names no language.
 */
export function speechLanguage(value: string | undefined): LanguageCode | undefined {
  const text = value?.trim().toLowerCase();
  if (!text || /^(?:und|unknown|zxx|mul)$/.test(text)) return undefined;
  const named = languageNames.get(text);
  if (named) return named;
  // A code, such as `en` or `en-US`, counts when it is one of the known ones.
  const base = /^([a-z]{2})(?:[-_][a-z0-9]{2,8})?$/.exec(text)?.[1];
  return base !== undefined && knownCodes.has(base) ? LanguageCodeSchema.parse(base) : undefined;
}

/**
 * Asks an OpenAI-compatible transcription endpoint, `POST /v1/audio/transcriptions`, with
 * `response_format=verbose_json`, whose answer carries the detected `language`. No language hint is
 * sent, so the model listens for itself, and nothing about the title goes with the audio.
 */
export class HttpSpeechLanguageId implements SpeechLanguageId {
  readonly #endpoint: URL;
  readonly #model: string;
  readonly #apiKey: string | undefined;
  readonly #timeoutMs: number;
  readonly #fetch: typeof fetch;

  constructor(options: HttpSpeechLanguageIdOptions) {
    const base = options.url.endsWith('/') ? options.url : `${options.url}/`;
    this.#endpoint = new URL('v1/audio/transcriptions', base);
    this.#model = options.model ?? 'whisper-1';
    this.#apiKey = options.apiKey;
    this.#timeoutMs = options.timeoutMs ?? 60_000;
    this.#fetch = options.fetch ?? fetch;
  }

  async identify(sample: AudioSample, options?: CallOptions): Promise<LanguageCode | undefined> {
    const form = new FormData();
    form.set('file', new Blob([sample.bytes], { type: sample.mimeType }), sample.fileName);
    form.set('model', this.#model);
    form.set('response_format', 'verbose_json');
    const timeout = AbortSignal.timeout(this.#timeoutMs);
    const signal = options?.signal ? AbortSignal.any([options.signal, timeout]) : timeout;

    let response: Response;
    try {
      response = await this.#fetch(this.#endpoint, {
        method: 'POST',
        body: form,
        headers: this.#apiKey ? { authorization: `Bearer ${this.#apiKey}` } : {},
        signal,
      });
    } catch (error) {
      options?.signal?.throwIfAborted();
      // The message never holds the address, which may carry a key.
      const reason = timeout.aborted ? 'did not answer in time' : 'could not be reached';
      throw new PluginError('unreachable', `The speech model ${reason}`, { cause: error });
    }
    if (response.status === 401 || response.status === 403) {
      throw new PluginError('auth', 'The speech model refused the key');
    }
    if (response.status >= 500) {
      throw new PluginError(
        'unreachable',
        `The speech model failed with ${String(response.status)}`,
      );
    }
    if (!response.ok) {
      throw new PluginError(
        'bad_response',
        `The speech model refused the sample with ${String(response.status)}`,
      );
    }
    let body: unknown;
    try {
      body = await response.json();
    } catch {
      throw new PluginError('bad_response', 'The speech model answered with something not JSON');
    }
    const parsed = TranscriptionSchema.safeParse(body);
    if (!parsed.success) {
      throw new PluginError('bad_response', 'The speech model answered with something unexpected');
    }
    return speechLanguage(parsed.data.language);
  }
}
