import type { MediaTypeModule } from '../plugins/index.js';
import { FakeMetadataProvider } from './metadata.js';
import { FakeReleaseParser } from './parser.js';

/**
 * A film module with the simplest rules that work: it matches on exact title and keeps every file.
 * Pass your own version of any part to replace it.
 */
export function createFakeMediaTypeModule(parts: Partial<MediaTypeModule> = {}): MediaTypeModule {
  const id = parts.id ?? 'film';
  return {
    id,
    metadata: new FakeMetadataProvider(),
    parser: new FakeReleaseParser(),
    buildQueries: (item) => [{ mediaType: id, kind: 'text', text: item.title.title }],
    matchRelease: (release, item) =>
      release.title === item.title.title
        ? { matches: true, episodes: [] }
        : { matches: false, reason: 'different title' },
    selectFiles: (files) => files.map((file) => ({ file, episodes: [] })),
    buildPath: ({ item, file }) => `${item.title.title}/${file.path.split('/').at(-1) ?? ''}`,
    buildFolder: ({ item }) => item.title.title,
    ...parts,
  };
}
