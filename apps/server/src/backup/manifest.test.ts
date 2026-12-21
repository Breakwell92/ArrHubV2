import { describe, expect, it } from 'vitest';
import { compareVersions, knownMigrations, manifestFormat, restoreProblem } from './manifest.js';

describe('compareVersions', () => {
  it('orders versions, with a pre-release before its release', () => {
    expect(compareVersions('1.2.3', '1.2.3')).toBe(0);
    expect(compareVersions('1.10.0', '1.9.9')).toBeGreaterThan(0);
    expect(compareVersions('0.9.0', '1.0.0')).toBeLessThan(0);
    expect(compareVersions('2.0.0-beta.2', '2.0.0')).toBeLessThan(0);
    expect(compareVersions('2.0.0-beta.10', '2.0.0-beta.2')).toBeGreaterThan(0);
    expect(compareVersions('unknown', '1.0.0')).toBeUndefined();
  });
});

describe('restoreProblem', () => {
  const migrations = knownMigrations();
  const all = [...migrations];
  const manifest = { format: manifestFormat, serverVersion: '1.2.0', migrations: all };

  it('knows every migration this server has', () => {
    expect(all[0]).toBe('20261220183210_initial_schema');
  });

  it('allows a backup from this version or an older one', () => {
    expect(restoreProblem(manifest, '1.2.0', migrations)).toBeUndefined();
    expect(
      restoreProblem({ ...manifest, migrations: all.slice(0, 1) }, '1.3.0', migrations),
    ).toBeUndefined();
  });

  it('refuses a backup from a newer server', () => {
    expect(restoreProblem(manifest, '1.1.9', migrations)).toBe(
      'It was made by ArrHub 1.2.0, which is newer than this server (1.1.9)',
    );
  });

  it('refuses a database with migrations this server lacks, whatever the version says', () => {
    const newer = { ...manifest, migrations: [...all, '20991231000000_from_the_future'] };
    expect(restoreProblem(newer, '1.2.0', migrations)).toContain('20991231000000_from_the_future');
  });

  it('refuses a newer manifest format', () => {
    expect(
      restoreProblem({ ...manifest, format: manifestFormat + 1 }, '1.2.0', migrations),
    ).toMatch(/format/);
  });
});
