import type { ServerUpdate, UpdateInstall } from '@arrhub/contracts';
import { fail } from './problem.js';

const steps: UpdateInstall['state'][] = ['waiting', 'downloading', 'installing', 'done'];

/** A server that is up to date until it is asked to check. An update moves on each time it is read. */
export const createMockUpdate = () => {
  let version = '2.0.0-mock';
  let checked = false;
  let step: number | undefined;
  const latest = {
    version: 'v2.1.0',
    notesUrl: 'https://github.com/Breakwell92/ArrHubV2/releases/tag/v2.1.0',
    publishedAt: new Date(Date.now() - 3_600_000).toISOString(),
  };
  const read = (): ServerUpdate => ({
    version,
    ...(checked && { latest, checkedAt: new Date().toISOString() }),
    available: checked && version !== '2.1.0',
    installer: { ok: true },
    ...(step !== undefined && {
      install: {
        state: steps[step] ?? 'done',
        at: new Date().toISOString(),
        version: latest.version,
      },
    }),
  });
  return {
    update: (): ServerUpdate => {
      if (step !== undefined && step < steps.length - 1) step += 1;
      if (step === steps.length - 1) version = '2.1.0';
      return read();
    },
    checkUpdate: (): ServerUpdate => {
      checked = true;
      return read();
    },
    installUpdate: (): ServerUpdate => {
      if (!read().available) fail(409, 'ArrHub is already up to date');
      step = 0;
      return read();
    },
  };
};
