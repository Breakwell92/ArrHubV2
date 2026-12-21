import type { AttentionEntry } from '@arrhub/contracts';
import { afterEach, describe, expect, it } from 'vitest';
import { defineFeature } from '../../app/feature.js';
import type { FeatureContext } from '../../app/feature.js';
import { asAdmin, createTestApp } from '../../testing/app.js';
import attentionFeature from '../attention/index.js';
import { generalSettingsKey, readSettings } from '../settings/general.js';
import { createStorageCheckFeature } from './index.js';

const closers: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  for (const close of closers.splice(0)) await close();
});

const apart = [
  '24 1 8:2 / / ro - ext4 /dev/sdc2 rw',
  '30 24 8:52 / /mnt/Backups ro - ext4 /dev/sdd4 rw',
  '31 24 8:52 /Movies /mnt/Backups/Movies rw - ext4 /dev/sdd4 rw',
].join('\n');
const together = [
  '24 1 8:2 / / ro - ext4 /dev/sdc2 rw',
  '30 24 8:52 / /mnt/Backups rw - ext4 /dev/sdd4 rw',
].join('\n');

const start = async (mountInfo: { text: string | undefined }) => {
  const feature = createStorageCheckFeature({
    readMountInfo: () => Promise.resolve(mountInfo.text),
    realpath: (path) => Promise.resolve(path),
    downloadFolders: () => ['/mnt/Backups/Downloads'],
    exists: () => Promise.resolve(true),
  });
  let events: FeatureContext['events'] | undefined;
  const probe = defineFeature((context) => {
    events = context.events;
  });
  const test = await createTestApp({
    features: { attention: attentionFeature, 'storage-check': feature, probe },
    config: { defaultIndexers: false },
  });
  closers.push(() => test.app.close());
  test.database.settings.set(generalSettingsKey, {
    ...readSettings(test.database),
    mediaFolders: [{ mediaType: 'film', path: '/mnt/Backups/Movies' }],
  });
  await test.app.ready();
  const open = async () => {
    // The check runs after ready without being awaited, so let it finish.
    await new Promise((resolve) => setTimeout(resolve, 20));
    const response = await test.app.inject({
      url: '/api/attention?resolved=false&kind=hard_links_unavailable',
      headers: asAdmin,
    });
    return response.json<{ items: AttentionEntry[] }>().items;
  };
  const diskSpace = () => events?.publish({ type: 'disk_space', disks: [] });
  return { open, diskSpace };
};

describe('storage check', () => {
  it('raises an item while the library folder is mounted apart from the downloads', async () => {
    const mountInfo = { text: apart };
    const { open, diskSpace } = await start(mountInfo);
    const [item, ...rest] = await open();
    expect(rest).toEqual([]);
    expect(item?.message).toContain(
      '/mnt/Backups/Downloads and the film folder /mnt/Backups/Movies',
    );

    // The same again isn't raised twice.
    diskSpace();
    expect(await open()).toHaveLength(1);

    // Reinstalled with --media /mnt/Backups: the next check resolves it.
    mountInfo.text = together;
    diskSpace();
    expect(await open()).toEqual([]);
  });

  it('raises nothing where there is no mountinfo', async () => {
    const { open } = await start({ text: undefined });
    expect(await open()).toEqual([]);
  });
});
