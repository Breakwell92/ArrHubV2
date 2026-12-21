#!/usr/bin/env node
import { startBridge } from './bridge.js';
import { readOptions, usage } from './options.js';

const options = readOptions(process.argv.slice(2), process.env);
if ('error' in options) {
  // stdout belongs to the protocol, so everything else goes to stderr.
  process.stderr.write(options.error === '' ? usage : `${options.error}\n\n${usage}`);
  process.exitCode = options.error === '' ? 0 : 2;
} else {
  try {
    await startBridge(options);
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    process.stderr.write(`Can't reach ArrHub at ${options.url}: ${reason}\n`);
    process.exitCode = 1;
  }
}
