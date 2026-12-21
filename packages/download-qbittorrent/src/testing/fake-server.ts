import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { Torrent } from '../torrent.js';
import type { TestTorrent } from './torrents.js';

/** Each stands for the releases that share its API: 4.6, 5.0 to 5.1, and 5.3. */
export type FakeVersion = '4.6.7' | '5.0.5' | '5.3.1';

const API_VERSIONS: Record<FakeVersion, string> = {
  '4.6.7': '2.9.3',
  '5.0.5': '2.11.2',
  '5.3.1': '2.16.2',
};

type Params = Record<string, string>;

interface FakeTorrent {
  row: Torrent;
  source: TestTorrent;
  hasMetadata: boolean;
  stopOnMetadata: boolean;
  /** The state it reaches once qBittorrent has caught up. */
  settlesTo?: string;
  priorities: number[];
  limits: Params;
}

class HttpError extends Error {
  constructor(readonly status: number) {
    super('refused');
  }
}

/**
 * Behaves like qBittorrent's WebUI API as its source has it, for the parts the client uses. It
 * reads requests as strictly as qBittorrent does. Nothing downloads until a test says so.
 */
export class FakeQbittorrent {
  readonly username = 'admin';
  readonly password = 'correct horse';
  readonly requests: { path: string; params: Params; headers: IncomingMessage['headers'] }[] = [];
  readonly categories = new Set<string>();
  readonly torrents = new Map<string, FakeTorrent>();
  /** The torrents it can add. A real one reads them from the file, or gets them from peers. */
  readonly known: TestTorrent[] = [];
  readonly preferences = { current_network_interface: '', mail_notification_password: 'mail-pw' };
  interfaces = ['lo', 'eth0'];
  /** How many times it lists torrents before one just added is there. */
  addDelay = 0;
  /** Accepts torrents and then never adds them. */
  loseTorrents = false;
  /** Answers every request with this instead. */
  broken: { status: number; body: string; location?: string } | undefined;
  /** Never answers. */
  hang = false;
  /** Lets anyone in, as it can for addresses it trusts. */
  open = false;
  basePath = '';
  version: FakeVersion;
  #sessions = new Set<string>();
  #nextSession = 1;
  #adding: { torrent: FakeTorrent; listings: number }[] = [];
  #server: Server | undefined;

  constructor(version: FakeVersion) {
    this.version = version;
  }

  async start(): Promise<string> {
    const server = createServer((request, response) => {
      if (this.hang) return;
      void this.#answer(request).then(({ status, body, headers }) => {
        response.writeHead(status, headers).end(body);
      });
    });
    this.#server = server;
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    return `http://127.0.0.1:${String((server.address() as AddressInfo).port)}`;
  }

  async stop(): Promise<void> {
    const server = this.#server;
    if (!server) return;
    this.#server = undefined;
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }

  expireSessions(): void {
    this.#sessions.clear();
  }

  count(path: string): number {
    return this.requests.filter((request) => request.path === path).length;
  }

  last(path: string): Params | undefined {
    return this.requests.findLast((request) => request.path === path)?.params;
  }

  /** The torrent's metadata comes from a peer. On libtorrent 2 that can change a hybrid's id. */
  deliverMetadata(v1: string): void {
    const torrent = this.#byV1(v1);
    torrent.hasMetadata = true;
    if (torrent.source.v2) {
      this.torrents.delete(torrent.row.hash);
      torrent.row.infohash_v2 = torrent.source.v2;
      torrent.row.hash = torrent.source.v2.slice(0, 40);
      this.torrents.set(torrent.row.hash, torrent);
    }
    this.#applyMetadata(torrent);
    // qBittorrent stops it by reloading it into libtorrent, which checks it again first.
    if (torrent.row.state !== 'metaDL' && torrent.stopOnMetadata) {
      torrent.settlesTo = torrent.row.state;
      torrent.row.state = 'checkingResumeData';
    }
  }

  /** Finishes the checks that follow metadata. */
  settle(): void {
    for (const torrent of this.torrents.values()) {
      if (torrent.settlesTo) torrent.row.state = torrent.settlesTo;
      delete torrent.settlesTo;
    }
  }

  update(v1: string, change: Partial<Torrent>): void {
    Object.assign(this.#byV1(v1).row, change);
  }

  limitsOf(v1: string): Params {
    return this.#byV1(v1).limits;
  }

  #byV1(v1: string): FakeTorrent {
    const torrent = [...this.torrents.values()].find(({ row }) => row.infohash_v1 === v1);
    if (!torrent) throw new Error('the fake has no such torrent');
    return torrent;
  }

  get #stopped(): string {
    return this.version === '4.6.7' ? 'paused' : 'stopped';
  }

  async #answer(
    request: IncomingMessage,
  ): Promise<{ status: number; body: string; headers: Record<string, string> }> {
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(chunk as Buffer);
    const url = new URL(request.url ?? '/', 'http://fake');
    const path = url.pathname.replace(`${this.basePath}/api/v2/`, '');
    const headers: Record<string, string> = {};
    try {
      const { params, files } =
        request.method === 'POST'
          ? readBody(request, Buffer.concat(chunks))
          : { params: Object.fromEntries(url.searchParams), files: [] };
      this.requests.push({ path, params, headers: request.headers });
      if (this.broken) {
        const { status, body, location } = this.broken;
        return { status, body, headers: location ? { location } : {} };
      }
      // It blocks requests that a browser sent for another site.
      const { origin, referer, 'sec-fetch-site': site } = request.headers;
      if (origin ?? referer ?? site) throw new HttpError(401);

      if (path === 'auth/login') {
        const ok =
          this.open || (params.username === this.username && params.password === this.password);
        if (!ok && this.version === '5.3.1') throw new HttpError(401);
        if (!ok) return { status: 200, body: 'Fails.', headers };
        const session = `session+/${String(this.#nextSession++)}`;
        this.#sessions.add(session);
        headers['set-cookie'] = `${this.#cookieName}=${session}; HttpOnly; SameSite=Lax; path=/`;
        return this.version === '5.3.1'
          ? { status: 204, body: '', headers }
          : { status: 200, body: 'Ok.', headers };
      }
      const [name, session] = request.headers.cookie?.split('=') ?? [];
      if (name !== this.#cookieName || !this.#sessions.has(session ?? '')) throw new HttpError(403);

      const result = this.#run(path, request.method ?? '', params, files);
      if (result === undefined) return { status: 200, body: '', headers };
      return {
        status: 200,
        body: typeof result === 'string' ? result : JSON.stringify(result),
        headers,
      };
    } catch (error) {
      if (!(error instanceof HttpError)) throw error;
      // It can repeat what was sent, so the client must not pass this on.
      return { status: error.status, body: `Error: ${Buffer.concat(chunks).toString()}`, headers };
    }
  }

  get #cookieName(): string {
    return this.version === '5.3.1' ? 'QBT_SID_8080' : 'SID';
  }

  #run(path: string, method: string, params: Params, files: Buffer[]): unknown {
    const isRead = /^(app\/|torrents\/(info|files|categories)$)/.test(path);
    if (method !== (isRead ? 'GET' : 'POST')) throw new HttpError(405);
    switch (path) {
      case 'app/webapiVersion':
        return API_VERSIONS[this.version];
      case 'app/preferences':
        return this.preferences;
      case 'app/networkInterfaceList':
        return this.interfaces.map((value) => ({ name: value, value }));
      case 'torrents/info':
        return this.#info(params);
      case 'torrents/files':
        return this.#files(params);
      case 'torrents/categories':
        return Object.fromEntries([...this.categories].map((name) => [name, { name }]));
      case 'torrents/createCategory':
        if (!this.#createCategory(need(params, 'category'))) throw new HttpError(409);
        return;
      case 'torrents/add':
        return this.#add(params, files);
      case 'torrents/filePrio': {
        const torrent = this.torrents.get(need(params, 'hash'));
        if (!torrent) throw new HttpError(404);
        if (!torrent.hasMetadata) throw new HttpError(409);
        for (const id of need(params, 'id').split('|')) {
          torrent.priorities[Number(id)] = Number(need(params, 'priority'));
        }
        return;
      }
      case 'torrents/setCategory': {
        const category = need(params, 'category');
        if (!this.categories.has(category)) throw new HttpError(409);
        for (const { row } of this.#each(params)) row.category = category;
        return;
      }
      case 'torrents/addTags':
        for (const { row } of this.#each(params)) {
          row.tags = [...new Set([...split(row.tags), ...split(need(params, 'tags'))])].join(', ');
        }
        return;
      case 'torrents/removeTags': {
        const gone = split(params.tags ?? '');
        for (const { row } of this.#each(params)) {
          row.tags = split(row.tags)
            .filter((tag) => gone.length > 0 && !gone.includes(tag))
            .join(', ');
        }
        return;
      }
      case this.version === '4.6.7' ? 'torrents/resume' : 'torrents/start':
        for (const { row } of this.#each(params)) {
          if (row.state === `${this.#stopped}DL`) row.state = 'stalledDL';
          if (row.state === `${this.#stopped}UP`) row.state = 'stalledUP';
        }
        return;
      case 'torrents/delete':
        need(params, 'deleteFiles');
        for (const { row } of this.#each(params)) this.torrents.delete(row.hash);
        return;
      case 'torrents/setShareLimits':
        for (const name of ['ratioLimit', 'seedingTimeLimit', 'inactiveSeedingTimeLimit']) {
          need(params, name);
        }
        if (this.version === '5.3.1') {
          need(params, 'shareLimitAction');
          need(params, 'shareLimitsMode');
        }
        for (const torrent of this.#each(params)) torrent.limits = params;
        return;
      default:
        throw new HttpError(404);
    }
  }

  #each(params: Params): FakeTorrent[] {
    const hashes = need(params, 'hashes').split('|');
    if (hashes.includes('all')) return [...this.torrents.values()];
    return hashes.flatMap((hash) => this.torrents.get(hash) ?? []);
  }

  #info(params: Params): Torrent[] {
    this.#adding = this.#adding.filter((adding) => {
      if (adding.listings-- > 0) return true;
      this.torrents.set(adding.torrent.row.hash, adding.torrent);
      return false;
    });
    const hashes = params.hashes?.split('|');
    return [...this.torrents.values()]
      .map(({ row }) => row)
      .filter((row) => hashes?.includes(row.hash) ?? true)
      .filter((row) => params.tag === undefined || split(row.tags).includes(params.tag));
  }

  #files(params: Params): unknown {
    const torrent = this.torrents.get(need(params, 'hash'));
    if (!torrent) throw new HttpError(404);
    if (!torrent.hasMetadata) return [];
    return torrent.source.files.map(({ path, sizeBytes }, index) => ({
      index,
      name: path,
      size: sizeBytes,
      priority: torrent.priorities[index],
      progress: 0,
    }));
  }

  #createCategory(name: string): boolean {
    if (/^\/|\/$|\/\/|\\/.test(name) || this.categories.has(name)) return false;
    this.categories.add(name);
    return true;
  }

  #add(params: Params, files: Buffer[]): unknown {
    const [file] = files;
    const source = this.known.find((torrent) =>
      file ? file.equals(torrent.content) : params.urls?.includes(torrent.v1),
    );
    if (!source) throw new HttpError(415);
    const isDuplicate = [...this.torrents.values()].some(({ source: other }) => other === source);
    if (isDuplicate) {
      if (this.version === '5.3.1') throw new HttpError(409);
      return 'Fails.';
    }
    const { category = '', tags = '', stopCondition } = params;
    if (category) this.#createCategory(category);
    const isStopped = params[this.#stopped] === 'true';
    const v2 = file ? (source.v2 ?? '') : '';
    const torrent: FakeTorrent = {
      source,
      hasMetadata: file !== undefined,
      stopOnMetadata: stopCondition === 'MetadataReceived' && !isStopped,
      priorities: source.files.map(() => 1),
      limits: {},
      row: {
        hash: v2.slice(0, 40) || source.v1,
        infohash_v1: source.v1,
        infohash_v2: v2,
        name: source.v1,
        state: isStopped ? `${this.#stopped}DL` : 'metaDL',
        category: this.categories.has(category) ? category : '',
        tags: split(tags).join(', '),
        size: 0,
        completed: 0,
        progress: 0,
        dlspeed: 0,
        eta: 8_640_000,
        num_complete: 0,
        num_incomplete: 0,
        save_path: '/downloads',
        content_path: '',
        inactive_seeding_time_limit: -2,
        ratio: 0,
        seeding_time: 0,
        ...(this.version === '5.3.1' && {
          share_limit_action: 'Default',
          share_limits_mode: 'Default',
        }),
      },
    };
    if (file) this.#applyMetadata(torrent);
    if (!this.loseTorrents) this.#adding.push({ torrent, listings: this.addDelay });
    if (this.version !== '5.3.1') return 'Ok.';
    return { success_count: 1, failure_count: 0, added_torrent_ids: [torrent.row.hash] };
  }

  #applyMetadata({ row, source, stopOnMetadata }: FakeTorrent): void {
    row.size = source.files.reduce((total, { sizeBytes }) => total + sizeBytes, 0);
    row.content_path = `/downloads/${source.files[0]?.path.split('/')[0] ?? ''}`;
    if (row.state === 'metaDL') row.state = stopOnMetadata ? `${this.#stopped}DL` : 'stalledDL';
  }
}

function need(params: Params, name: string): string {
  const value = params[name];
  if (value === undefined) throw new HttpError(400);
  return value;
}

function split(tags: string): string[] {
  return tags.split(',').flatMap((tag) => tag.trim() || []);
}

/** Follows qBittorrent's own parser, which wants a length and a line break after the last part. */
function readBody(request: IncomingMessage, body: Buffer): { params: Params; files: Buffer[] } {
  const { 'content-type': type = '', 'content-length': length } = request.headers;
  if (Number(length) !== body.length) throw new HttpError(400);
  if (type.startsWith('application/x-www-form-urlencoded')) {
    return { params: Object.fromEntries(new URLSearchParams(body.toString())), files: [] };
  }
  const boundary = /^multipart\/form-data; *boundary=(.+)$/.exec(type)?.[1];
  const text = body.toString('latin1');
  const end = `--${boundary ?? ''}--\r\n`;
  if (!boundary || !text.endsWith(end)) throw new HttpError(400);
  const params: Params = {};
  const files: Buffer[] = [];
  for (const part of text.slice(0, -end.length).split(`--${boundary}\r\n`).slice(1)) {
    const headerEnd = part.indexOf('\r\n\r\n');
    const header = part.slice(0, headerEnd);
    const value = Buffer.from(part.slice(headerEnd + 4).replace(/\r\n$/, ''), 'latin1');
    const name = /; name="([^"]*)"/.exec(header)?.[1];
    if (name === undefined) throw new HttpError(400);
    if (header.includes('; filename=')) files.push(value);
    else params[name] = value.toString();
  }
  return { params, files };
}
