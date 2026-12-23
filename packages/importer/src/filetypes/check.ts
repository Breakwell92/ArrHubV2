// Looks at the file list of each grab before it downloads. Grabs are added to stop once their file
// list arrives; this leaves out the files ArrHub has no use for and starts them, or refuses them.
import { PluginError } from '@arrhub/contracts';
import type { CallOptions, DownloadClient, Grab, GrabId, TorrentStatus } from '@arrhub/contracts';
import { fileCheckTag, grabTag } from '@arrhub/search';
import { FailureError } from '../failures/failures.js';
import type { FailureHandler } from '../failures/failures.js';
import { isOurs } from '../failures/ports.js';
import type { FailureDeps } from '../failures/ports.js';
import { decideFiles } from './policy.js';

export type FileTypeDeps = Pick<FailureDeps, 'client' | 'store' | 'log'> & {
  /** Removes a refused grab, blocklists its release and searches again. */
  failures: Pick<FailureHandler, 'failRelease'>;
};

export class FileTypeCheck {
  readonly #deps: FileTypeDeps;
  /** Grabs that need no more looks. After a restart each gets one more, which changes nothing. */
  readonly #done = new Set<GrabId>();

  constructor(deps: FileTypeDeps) {
    this.#deps = deps;
  }

  /** Checks every grab still downloading whose file list has arrived, once. */
  async check(options: CallOptions = {}): Promise<void> {
    const client = this.#deps.client();
    if (!client) return;
    const grabs = this.#deps.store.grabs.list({ status: 'sent' });
    const sent = new Set(grabs.map(({ id }) => id));
    for (const id of this.#done) if (!sent.has(id)) this.#done.delete(id);
    for (const grab of grabs) {
      options.signal?.throwIfAborted();
      if (this.#done.has(grab.id)) continue;
      try {
        const torrents = await client.listByTag(grabTag(grab.id), options);
        if (torrents.length === 0) continue;
        let done = true;
        for (const torrent of torrents) {
          done = (await this.#checkTorrent(grab, torrent, client, options)) && done;
        }
        if (done) this.#done.add(grab.id);
      } catch (error) {
        options.signal?.throwIfAborted();
        // Tried again at the next check. A torrent waiting for this one stays stopped until then.
        if (!(error instanceof PluginError) && !(error instanceof FailureError)) throw error;
        this.#deps.log?.warn({ err: error, grabId: grab.id }, "a grab's files were not checked");
      }
    }
  }

  /** Whether the torrent needs no more looks. */
  async #checkTorrent(
    grab: Grab,
    torrent: TorrentStatus,
    client: DownloadClient,
    options: CallOptions,
  ): Promise<boolean> {
    const { store, failures, log } = this.#deps;
    const { infoHash, status } = torrent;
    // Only torrents ArrHub added have this tag, whatever category they are in.
    const waiting = torrent.tags.includes(fileCheckTag);
    const ours = isOurs(torrent, grab.id);
    if (!waiting && !ours) return true;
    const title = store.titles.get(grab.titleId);
    const files = await client.getFiles(infoHash, options);
    if (!files) return false;

    if (title) {
      const platform = store.releases.get(grab.releaseId)?.parsed.platform;
      const decision = decideFiles(files, title.mediaType, platform);
      if (decision.action === 'refuse') {
        // `failRelease` only removes torrents in ArrHub's categories.
        if (!ours) await client.remove(infoHash, { ...options, deleteData: true });
        await failures.failRelease(grab.id, decision.reason, {
          ...options,
          blocklistReason: 'wrong_release',
        });
        return true;
      }
      const skipped = new Set(decision.skip.map(({ index }) => index));
      const wanted = files.filter((file) => file.wanted && !skipped.has(file.index));
      if (wanted.length > 0 && files.some((file) => file.wanted && skipped.has(file.index))) {
        await client.setWantedFiles(
          infoHash,
          wanted.map(({ index }) => index),
          options,
        );
        log?.info(
          { grabId: grab.id, skipped: decision.skip.map(({ path }) => path) },
          'files of a type ArrHub does not need were left out of a download',
        );
      }
    }
    if (!waiting) return true;
    // qBittorrent still has to stop it. Started before that, it would stop afterwards and stay so.
    const stopped = status === 'paused' || status === 'complete';
    if (!stopped && status !== 'seeding') return false;
    if (stopped) await client.start(infoHash, options);
    await client.removeTags(infoHash, [fileCheckTag], options);
    return true;
  }
}
