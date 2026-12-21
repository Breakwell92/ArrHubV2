#!/usr/bin/env node
// `arrhub-backup backup|list|restore`. See cli.ts for the usage.
import { text } from 'node:stream/consumers';
import { runCli } from './cli.js';

process.exitCode = await runCli(process.argv.slice(2), process.env, {
  out: (line) => {
    console.log(line);
  },
  err: (line) => {
    console.error(line);
  },
  readStdin: () => text(process.stdin),
});
