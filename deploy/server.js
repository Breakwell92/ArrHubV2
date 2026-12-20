// Starts ArrHub from a release folder: `node server.js`. Settings come from ARRHUB_* environment
// variables, or config.json in the data folder. See README.md.
const [major] = process.versions.node.split('.');
if (major !== '22') {
  console.error(`ArrHub needs Node 22, and this is Node ${process.versions.node}.`);
  process.exit(1);
}
// Imported after the check, so an old Node fails with that message rather than a syntax error.
await import('./app/dist/index.js');
