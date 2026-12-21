import { gameReleaseParser } from '@arrhub/parser';
import { describe, expect, it } from 'vitest';
import { buildGamePath, safeName } from './naming.js';
import { gameItem } from './testing/game.js';

const release = gameReleaseParser.parse('Starfall.Odyssey.NSW-VENOM');

describe('buildGamePath', () => {
  it('puts a file under its platform and game, as it was released', () => {
    const item = gameItem({ title: 'Starfall Odyssey: Part II', year: 2019 });
    expect(
      buildGamePath(
        {
          item,
          release,
          episodes: [],
          file: { path: 'Starfall.Odyssey.NSW-VENOM/venom-so.nsp', sizeBytes: 1 },
        },
        'switch',
      ),
    ).toBe(
      'Nintendo Switch/Starfall Odyssey - Part II (2019)/Starfall.Odyssey.NSW-VENOM/venom-so.nsp',
    );
  });

  it('keeps a lone ROM by its own name, without a year it lacks', () => {
    const item = gameItem({ title: 'Starfall' });
    expect(
      buildGamePath(
        { item, release, episodes: [], file: { path: 'Starfall (USA).sfc', sizeBytes: 1 } },
        'snes',
      ),
    ).toBe('Super Nintendo/Starfall/Starfall (USA).sfc');
  });
});

describe('safeName', () => {
  it('drops what Windows refuses, and never climbs out', () => {
    expect(safeName('What? <Now>*. ')).toBe('What Now');
    expect(safeName('..')).toBe('_');
    expect(safeName('a|b')).toBe('ab');
  });
});
