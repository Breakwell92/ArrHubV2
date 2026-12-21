import { createMockApi } from '@arrhub/contracts/mock';
import { setupWorker } from 'msw/browser';
import { sampleVideoHandler } from './sample-video';

/** Answers every API request from the contract's mock, in a service worker. */
export const startMockApi = async () => {
  // First, so the player gets a real video instead of the contract mock's placeholder bytes.
  const sample = await sampleVideoHandler();
  // An end-to-end test can play a server without a TMDB key by setting this before the page loads.
  const tmdb = sessionStorage.getItem('arrhub.mock.tmdb') !== 'off';
  await setupWorker(sample, ...createMockApi({ tmdb }).handlers).start({
    onUnhandledFrame: 'bypass',
  });
};
