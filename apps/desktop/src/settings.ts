// What the desktop app remembers between runs, kept as JSON in Electron's userData folder.
import type { FileSystem } from './system.js';

/** A server this app installed on this computer. */
export type LocalInstall =
  | {
      /** Unpacked in a per-user folder and run by this app while it is open. Windows. */
      kind: 'process';
      dir: string;
      version: string;
      port: number;
    }
  | {
      /** Installed as the arrhub systemd service by deploy/install.sh. Linux. */
      kind: 'linux-service';
      version: string;
      port: number;
    };

export interface WindowBounds {
  x?: number;
  y?: number;
  width: number;
  height: number;
  maximized: boolean;
}

export interface DesktopSettings {
  /** Missing until the first-run choice is made. */
  serverUrl?: string;
  /** Present when the server is the one this app installed. */
  local?: LocalInstall;
  window?: WindowBounds;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const isPort = (value: unknown): value is number =>
  typeof value === 'number' && Number.isInteger(value) && value > 0 && value < 65_536;
const isText = (value: unknown): value is string => typeof value === 'string' && value !== '';
const isNumber = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value);

const parseLocal = (value: unknown): LocalInstall | undefined => {
  if (!isRecord(value) || !isText(value.version) || !isPort(value.port)) return undefined;
  if (value.kind === 'process' && isText(value.dir)) {
    return { kind: 'process', dir: value.dir, version: value.version, port: value.port };
  }
  if (value.kind === 'linux-service') {
    return { kind: 'linux-service', version: value.version, port: value.port };
  }
  return undefined;
};

const parseWindow = (value: unknown): WindowBounds | undefined => {
  if (!isRecord(value) || !isNumber(value.width) || !isNumber(value.height)) return undefined;
  const bounds: WindowBounds = {
    width: value.width,
    height: value.height,
    maximized: value.maximized === true,
  };
  if (isNumber(value.x) && isNumber(value.y)) {
    bounds.x = value.x;
    bounds.y = value.y;
  }
  return bounds;
};

/** Reads saved settings, keeping what is valid and dropping the rest. */
export const parseSettings = (value: unknown): DesktopSettings => {
  if (!isRecord(value)) return {};
  const settings: DesktopSettings = {};
  if (isText(value.serverUrl)) settings.serverUrl = value.serverUrl;
  const local = parseLocal(value.local);
  if (local) settings.local = local;
  const window = parseWindow(value.window);
  if (window) settings.window = window;
  return settings;
};

export class SettingsStore {
  private settings: DesktopSettings = {};

  constructor(
    private readonly file: string,
    private readonly fs: FileSystem,
  ) {}

  /** Reads the file. A missing or broken one starts the first-run choice again. */
  async load(): Promise<DesktopSettings> {
    const text = await this.fs.readText(this.file);
    try {
      this.settings = text === undefined ? {} : parseSettings(JSON.parse(text));
    } catch {
      this.settings = {};
    }
    return this.settings;
  }

  get(): DesktopSettings {
    return this.settings;
  }

  /** Changes some settings and saves them. An undefined value removes that setting. */
  async update(patch: { [K in keyof DesktopSettings]?: DesktopSettings[K] | undefined }) {
    const next: Record<string, unknown> = { ...this.settings };
    for (const [key, value] of Object.entries(patch)) {
      if (value === undefined) Reflect.deleteProperty(next, key);
      else next[key] = value;
    }
    this.settings = parseSettings(next);
    await this.fs.writeText(this.file, `${JSON.stringify(this.settings, null, 2)}\n`);
    return this.settings;
  }
}
