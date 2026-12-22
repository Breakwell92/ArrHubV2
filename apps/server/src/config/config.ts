import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { delimiter, dirname, join, resolve } from 'node:path';
import { parseNetwork } from '@arrhub/mcp';
import { contactPattern } from '@arrhub/metadata-musicbrainz';
import { z } from 'zod';

// The name a feature asks for, such as `tmdb`. The same in the file and in the environment.
const secretName = z.string().regex(/^[a-z0-9_]+$/, 'use lower case letters, digits and _');

// An outside service's address. http too, for a fake on this computer.
const serviceUrl = z.url({ protocol: /^https?$/, error: 'use an http or https address' });

const ConfigSchema = z.strictObject({
  /** Holds the database and the logs. */
  dataDir: z.string().min(1),
  host: z.string().min(1).default('0.0.0.0'),
  port: z.coerce.number<number | string>().int().min(0).max(65_535).default(4848),
  /**
   * Opens a second port for people outside the home: only what family may do, and always with
   * sign-in. Off unless given. An https proxy on this computer passes the internet's requests on.
   */
  familyPort: z.coerce.number<number | string>().int().min(0).max(65_535).optional(),
  familyHost: z.string().min(1).default('127.0.0.1'),
  /** The folders media may be read from and written to. */
  mediaRoots: z.array(z.string().min(1)).default([]),
  /** The built web UI. */
  webDir: z.string().min(1),
  logLevel: z.enum(['trace', 'debug', 'info', 'warn', 'error']).default('info'),
  /** Signs in as an administrator without pairing. */
  adminToken: z
    .string()
    .regex(/^\S{16,}$/, 'use at least 16 characters, without spaces')
    .optional(),
  /** Keys for outside services. Long enough to find in a log line without hiding other text. */
  secrets: z.record(secretName, z.string().min(8)).default({}),
  /** TMDB's API and image addresses, and AniList's API. Their real ones unless given. */
  tmdbUrl: serviceUrl.optional(),
  tmdbImageUrl: serviceUrl.optional(),
  anilistUrl: serviceUrl.optional(),
  /**
   * A URL or email address MusicBrainz can reach whoever runs this server at, which goes in the
   * User-Agent of its requests. The project's page unless given.
   */
  musicbrainzContact: z
    .string()
    .trim()
    .regex(contactPattern, { error: 'use a URL or email address, without parentheses' })
    .optional(),
  /**
   * OpenSubtitles' API, its real one unless given. Its key is `secrets.opensubtitles`, and the
   * account that downloads is this username with `secrets.opensubtitles_password`.
   */
  opensubtitlesUrl: serviceUrl.optional(),
  opensubtitlesUsername: z.string().min(1).optional(),
  /**
   * The speech language check of imported files: an OpenAI-compatible transcription server, such as
   * a Whisper model on another PC. Off unless given. Its key, if any, is `secrets.speech`.
   */
  speechUrl: serviceUrl.optional(),
  /** The model the speech server is asked for. `whisper-1` unless given. */
  speechModel: z.string().min(1).optional(),
  /** Adds the public indexers on the first start. */
  defaultIndexers: z.boolean().default(true),
  /** Where MCP may be used from while it is limited to the home network. Loopback, LANs and Tailscale unless given. */
  mcpHomeNetworks: z
    .array(
      z.string().refine((value) => parseNetwork(value) !== undefined, {
        error: 'use networks such as 192.168.0.0/16',
      }),
    )
    .min(1)
    .optional(),
});
export type Config = Readonly<z.output<typeof ConfigSchema>>;

type ConfigInput = Partial<z.input<typeof ConfigSchema>>;
type Values = Record<string, unknown>;

/** The configuration is wrong. The message says where, and never what the value was. */
export class ConfigError extends Error {
  override readonly name = 'ConfigError';
}

const defaultDataDir = (env: NodeJS.ProcessEnv): string =>
  process.platform === 'win32'
    ? join(env.LOCALAPPDATA ?? join(homedir(), 'AppData', 'Local'), 'ArrHub')
    : join(env.XDG_DATA_HOME ?? join(homedir(), '.local', 'share'), 'arrhub');

const secretPrefix = 'ARRHUB_SECRET_';

// Anything else stays a string, which the schema refuses.
const booleanOf = (value: string | undefined) =>
  value === 'true' ? true : value === 'false' ? false : value;

const readEnv = (env: NodeJS.ProcessEnv): Values => {
  const secrets = Object.entries(env)
    .filter(([name, value]) => name.startsWith(secretPrefix) && value)
    .map(([name, value]) => [name.slice(secretPrefix.length).toLowerCase(), value] as const);
  const values = {
    dataDir: env.ARRHUB_DATA_DIR,
    host: env.ARRHUB_HOST,
    port: env.ARRHUB_PORT,
    familyPort: env.ARRHUB_FAMILY_PORT,
    familyHost: env.ARRHUB_FAMILY_HOST,
    mediaRoots: env.ARRHUB_MEDIA_ROOTS?.split(delimiter).filter(Boolean),
    webDir: env.ARRHUB_WEB_DIR,
    logLevel: env.ARRHUB_LOG_LEVEL,
    adminToken: env.ARRHUB_ADMIN_TOKEN,
    secrets: secrets.length > 0 ? Object.fromEntries(secrets) : undefined,
    tmdbUrl: env.ARRHUB_TMDB_URL,
    tmdbImageUrl: env.ARRHUB_TMDB_IMAGE_URL,
    anilistUrl: env.ARRHUB_ANILIST_URL,
    musicbrainzContact: env.ARRHUB_MUSICBRAINZ_CONTACT,
    opensubtitlesUrl: env.ARRHUB_OPENSUBTITLES_URL,
    opensubtitlesUsername: env.ARRHUB_OPENSUBTITLES_USERNAME,
    speechUrl: env.ARRHUB_SPEECH_URL,
    speechModel: env.ARRHUB_SPEECH_MODEL,
    defaultIndexers: booleanOf(env.ARRHUB_DEFAULT_INDEXERS),
    mcpHomeNetworks: env.ARRHUB_MCP_HOME_NETWORKS
      ? env.ARRHUB_MCP_HOME_NETWORKS.split(',').map((network) => network.trim())
      : undefined,
  };
  // Docker Compose passes a variable that isn't set as an empty one.
  return Object.fromEntries(
    Object.entries(values).filter(([, value]) => value !== undefined && value !== ''),
  );
};

const isRecord = (value: unknown): value is Values =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const readConfigFile = (path: string): Values => {
  let parsed: unknown;
  try {
    // Windows editors may start the file with a byte order mark.
    parsed = JSON.parse(readFileSync(path, 'utf8').replace(/^\uFEFF/, ''));
  } catch (error) {
    // The error from JSON.parse quotes the file, which may hold secrets.
    if (error instanceof SyntaxError) throw new ConfigError(`${path} is not valid JSON`);
    const reason = error instanceof Error ? error.message : String(error);
    throw new ConfigError(`${path} can't be read: ${reason}`);
  }
  if (!isRecord(parsed)) throw new ConfigError(`${path} must hold a JSON object`);
  return parsed;
};

/** Makes the paths absolute, so they don't change meaning with the folder the server starts in. */
const resolvePaths = (values: Values, base: string): Values => {
  const absolute = (value: unknown) =>
    typeof value === 'string' && value !== '' ? resolve(base, value) : value;
  const result = { ...values };
  for (const key of ['dataDir', 'webDir']) if (key in result) result[key] = absolute(result[key]);
  if (Array.isArray(result.mediaRoots)) result.mediaRoots = result.mediaRoots.map(absolute);
  return result;
};

/**
 * Reads the configuration. An environment variable wins over the file, and the file over
 * `defaults`. The file is ARRHUB_CONFIG, or config.json in the data folder if there is one.
 */
export const loadConfig = (env: NodeJS.ProcessEnv, defaults: ConfigInput = {}): Config => {
  const fromEnv = resolvePaths(readEnv(env), process.cwd());
  const base: Values = {
    dataDir: defaultDataDir(env),
    // The same from src/config and dist/config.
    webDir: resolve(import.meta.dirname, '../../../web/dist'),
    ...defaults,
  };
  const file = env.ARRHUB_CONFIG
    ? resolve(env.ARRHUB_CONFIG)
    : join(String(fromEnv.dataDir ?? base.dataDir), 'config.json');
  const fromFile =
    env.ARRHUB_CONFIG || existsSync(file) ? resolvePaths(readConfigFile(file), dirname(file)) : {};

  const merged = { ...base, ...fromFile, ...fromEnv };
  // One secret in the environment must not hide the others in the file.
  if (isRecord(fromFile.secrets) && isRecord(fromEnv.secrets)) {
    merged.secrets = { ...fromFile.secrets, ...fromEnv.secrets };
  }
  const result = ConfigSchema.safeParse(merged);
  if (result.success) return result.data;
  const problems = result.error.issues.map(
    ({ path, message }) => `  ${path.join('.') || 'config'}: ${message}`,
  );
  throw new ConfigError(`The configuration is not valid:\n${problems.join('\n')}`);
};
