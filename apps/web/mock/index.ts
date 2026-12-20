import { createMockApi } from '@arrhub/contracts/mock';
import { setupWorker } from 'msw/browser';

/** Answers every API request from the contract's mock, in a service worker. */
export const startMockApi = async () => {
  await setupWorker(...createMockApi().handlers).start({ onUnhandledFrame: 'bypass' });
};
