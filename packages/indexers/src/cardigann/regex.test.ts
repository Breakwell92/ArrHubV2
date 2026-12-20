import { describe, expect, it } from 'vitest';
import { DefinitionError } from './errors.js';
import { dotnetRegex, dotnetReplace, mayBacktrackBadly } from './regex.js';

const replace = (text: string, pattern: string, replacement: string) =>
  dotnetReplace(text, dotnetRegex(pattern, true), replacement);

describe('dotnetRegex', () => {
  it('reads a leading (?i) as a flag', () => {
    expect(dotnetRegex('(?i)hdtv').test('HDTV')).toBe(true);
    expect(dotnetRegex('hdtv').test('HDTV')).toBe(false);
  });

  it('matches words and boundaries in any script, as .NET does', () => {
    expect(replace('Сезон: 2', String.raw`(\w+)`, '[$1]')).toBe('[Сезон]: [2]');
    expect(replace('Files-х', String.raw`\bFiles-х\b`, 'ok')).toBe('ok');
    expect(replace('аbc', String.raw`\bbc`, 'x')).toBe('аbc');
  });

  it('knows .NET block names, and \\W inside a class', () => {
    expect(replace('Гарри / Harry', String.raw`[\p{IsCyrillic}]+`, '')).toBe(' / Harry');
    expect(replace('映画 2024', String.raw`([\p{IsCJKUnifiedIdeographs}\W]+)`, '.')).toBe('.2024');
    expect(dotnetRegex(String.raw`[^\p{IsCyrillic}]`).test('ж')).toBe(false);
  });

  it('takes braces that are not quantifiers as themselves', () => {
    expect(replace('A {Tags: x}', '(.+?)( {Tags:.+)', '$1')).toBe('A');
    expect(dotnetRegex(String.raw`\d{2,}`).test('12')).toBe(true);
    expect(replace('a]b', 'a]', 'c')).toBe('cb');
  });

  it('keeps escapes JavaScript would refuse as plain characters', () => {
    expect(replace("it's", String.raw`\'`, '')).toBe('its');
    expect(replace('a-b', String.raw`[\-]`, '+')).toBe('a+b');
  });

  it('converts named groups and lookarounds', () => {
    expect(replace('ab', "(?'first'a)(?<=a)b", '${first}')).toBe('a');
    expect(replace('xOVA', '(?<![A-Za-z0-9])(OVA)', 'Y')).toBe('xOVA');
  });

  it('refuses what it cannot translate', () => {
    for (const pattern of ['(?>a)', 'a(?i)b', '(?x)a', String.raw`\G`, '[a-z-[aeiou]]', '[a']) {
      expect(() => dotnetRegex(pattern), pattern).toThrow(DefinitionError);
    }
  });
});

describe('dotnetReplace', () => {
  it('expands .NET replacements', () => {
    expect(replace('3001069', String.raw`\b(\d+)\d{3}\b`, '${1}000')).toBe('3001000');
    expect(replace('ab', '(a)(b)', '$2$1$0$$')).toBe('baab$');
    expect(replace('ab', '(a)', '$9')).toBe('$9b');
    expect(replace('ab', '(x)?a', '[$1]')).toBe('[]b');
  });
});

describe('mayBacktrackBadly', () => {
  it('finds repeats inside repeats', () => {
    expect(mayBacktrackBadly('(a+)+')).toBe(true);
    expect(mayBacktrackBadly(String.raw`(?:\w*\s)*x`)).toBe(true);
    expect(mayBacktrackBadly('((a+))*')).toBe(true);
    expect(mayBacktrackBadly('(a+){2,}')).toBe(true);
  });

  it('lets bounded and single repeats through', () => {
    expect(mayBacktrackBadly(String.raw`(\d+(?:-\d+)?)\s*из`)).toBe(false);
    expect(mayBacktrackBadly('(a+)?b')).toBe(false);
    expect(mayBacktrackBadly('[(a+)]+')).toBe(false);
    expect(mayBacktrackBadly(String.raw`\(a+\)+`)).toBe(false);
  });
});
