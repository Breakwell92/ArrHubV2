// Fakes for tests: Radarr, Sonarr and Prowlarr on loopback, and V2 in memory.
export { startFakeArr, type FakeArr, type SeenRequest } from './fake-arr.js';
export * as fixtures from './fixtures.js';
export { createMemoryTarget, type MemoryTargetSeed } from './memory-target.js';
