// Just enough of qBittorrent's WebUI API for the stack to set up its seeder.
import { setTimeout as sleep } from 'node:timers/promises';

export interface TorrentInfo {
  hash: string;
  name: string;
  state: string;
  progress: number;
}

export class WebUi {
  #cookie = '';

  constructor(
    readonly url: string,
    readonly username: string,
    readonly password: string,
  ) {}

  /** Signs in, trying again while the container starts. */
  async signIn(timeoutMs = 60_000): Promise<void> {
    const until = Date.now() + timeoutMs;
    for (;;) {
      try {
        const body = new URLSearchParams({ username: this.username, password: this.password });
        const response = await fetch(`${this.url}/api/v2/auth/login`, { method: 'POST', body });
        // `SID` up to 5.1, and `QBT_SID_<port>` after.
        const cookie = response.headers
          .getSetCookie()
          .map((line) => line.split(';', 1)[0] ?? '')
          .find((pair) => /^(?:QBT_)?SID\w*=./.test(pair));
        if (response.ok && cookie) {
          this.#cookie = cookie;
          return;
        }
        if (response.ok) throw new Error(`${this.url} refused the e2e login`);
      } catch (error) {
        if (error instanceof Error && error.message.includes('refused')) throw error;
      }
      if (Date.now() > until) throw new Error(`qBittorrent at ${this.url} did not start`);
      await sleep(1000);
    }
  }

  async #post(path: string, body: URLSearchParams | FormData): Promise<string> {
    const response = await fetch(`${this.url}/api/v2/${path}`, {
      method: 'POST',
      headers: { cookie: this.#cookie },
      body,
    });
    const text = await response.text();
    if (!response.ok)
      throw new Error(`qBittorrent ${path} answered ${String(response.status)}: ${text}`);
    return text;
  }

  /** Adds a torrent whose files are already in `savePath`, so it checks them and seeds. */
  async addSeeding(name: string, file: Uint8Array, savePath: string): Promise<void> {
    const form = new FormData();
    form.set('torrents', new Blob([file], { type: 'application/x-bittorrent' }), `${name}.torrent`);
    form.set('savepath', savePath);
    form.set('paused', 'false');
    form.set('stopped', 'false');
    await this.#post('torrents/add', form);
  }

  async torrents(): Promise<TorrentInfo[]> {
    return JSON.parse(await this.#post('torrents/info', new URLSearchParams())) as TorrentInfo[];
  }

  /** Waits until every hash is complete and seeding. */
  async waitForSeeding(hashes: readonly string[], timeoutMs = 60_000): Promise<void> {
    const until = Date.now() + timeoutMs;
    for (;;) {
      const torrents = await this.torrents();
      const ready = hashes.every((hash) =>
        torrents.some(
          (torrent) =>
            torrent.hash === hash &&
            torrent.progress === 1 &&
            /^(uploading|stalledUP|forcedUP|queuedUP)$/.test(torrent.state),
        ),
      );
      if (ready) return;
      if (Date.now() > until) {
        const states = torrents.map(
          ({ name, state, progress }) => `${name}: ${state} ${String(progress)}`,
        );
        throw new Error(`The seeder is not seeding everything:\n${states.join('\n')}`);
      }
      await sleep(500);
    }
  }
}
