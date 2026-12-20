import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { accentVariables, contrast, tint } from './colours';
import { accentPresets } from './theme';

const accents = [
  ...accentPresets.map(({ value }) => value),
  ...['#000000', '#ffffff', '#ffff00', '#0000ff', '#808080', '#ff0000', '#767676'],
];

describe('accentVariables', () => {
  it.each(accents)('keeps text readable with %s', (accent) => {
    const variables = accentVariables(accent);
    expect(contrast(accent, variables['--primary-foreground'])).toBeGreaterThanOrEqual(4.5);
    for (const theme of ['light', 'dark'] as const) {
      const text = variables[`--brand-${theme}`];
      expect(contrast(text, tint(accent, theme))).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('matches the defaults in theme.css', () => {
    const css = readFileSync(`${import.meta.dirname}/theme.css`, 'utf8');
    for (const [name, value] of Object.entries(accentVariables(accentPresets[0].value))) {
      expect(css).toContain(`${name}: ${value};`);
    }
  });
});
