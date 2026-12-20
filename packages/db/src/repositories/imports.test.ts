import { ImportResultIdSchema } from '@arrhub/contracts';
import type { ImportResult } from '@arrhub/contracts';
import { beforeEach, describe, expect, it } from 'vitest';
import { openMemoryDatabase } from '../database.js';
import type { Database } from '../database.js';
import { addGrabbedFilm } from '../testing/fixtures.js';

let database: Database;
beforeEach(() => {
  database = openMemoryDatabase();
});

describe('ImportRepository', () => {
  it('holds an import, then replaces the hold with its result', () => {
    const { download, title } = addGrabbedFilm(database);
    expect(database.imports.get(download.id)).toBeUndefined();

    database.imports.hold(download.id, 'Waiting for the language check');
    expect(database.imports.get(download.id)).toMatchObject({
      heldReason: 'Waiting for the language check',
    });

    const result: ImportResult = {
      id: ImportResultIdSchema.parse('0b5c3a52-8d0c-4c4e-9f0e-3c6d3f2b1a09'),
      downloadItemId: download.id,
      titleId: title.id,
      status: 'imported',
      files: [{ sourcePath: '/downloads/a.mkv', destinationPath: '/films/a.mkv', sizeBytes: 1 }],
      createdAt: '2026-12-20T10:00:00.000Z',
    };
    database.imports.finish(result);
    const record = database.imports.get(download.id);
    expect(record).toMatchObject({ result });
    expect(record).not.toHaveProperty('heldReason');
  });

  it('goes with its download', () => {
    const { download } = addGrabbedFilm(database);
    database.imports.hold(download.id, 'Waiting');
    database.downloads.delete(download.id);
    expect(database.imports.get(download.id)).toBeUndefined();
    expect(database.imports.delete(download.id)).toBe(false);
  });
});
