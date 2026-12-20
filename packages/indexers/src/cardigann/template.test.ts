import { describe, expect, it } from 'vitest';
import { DefinitionError } from './errors.js';
import { render, type Value } from './template.js';

const variables = new Map<string, Value>([
  ['.Keywords', 'big buck'],
  ['.Config.sort', 'id'],
  ['.Config.filter-id', '2'],
  ['.Config.on', true],
  ['.Config.off', false],
  ['.Categories', ['1', '2']],
  ['.Result.empty', ''],
  ['.Result.type', 'web'],
]);
const run = (source: string) => render(source, variables);

describe('render', () => {
  it('prints variables, and nothing for unknown ones', () => {
    expect(run('q={{ .Keywords }}&s={{.Config.sort}}&f={{ .Config.filter-id }}{{ .Nope }}')).toBe(
      'q=big buck&s=id&f=2',
    );
  });

  it('chooses with if, else if and else', () => {
    expect(run('{{ if .Config.on }}a{{ else }}b{{ end }}')).toBe('a');
    expect(run('{{ if .Config.off }}a{{ else if .Keywords }}b{{ else }}c{{ end }}')).toBe('b');
    expect(run('{{ if .Result.empty }}a{{ end }}')).toBe('');
  });

  it('runs and, or, not, eq and ne as Go does', () => {
    expect(run('{{ or (.Result.empty) (.Keywords) }}')).toBe('big buck');
    expect(run('{{ and .Config.on .Keywords }}')).toBe('big buck');
    expect(run('{{ if and (eq .Result.type "web") (ne .Config.sort "x") }}y{{ end }}')).toBe('y');
    expect(run('{{ if eq .Result.type "dvd" "web" }}y{{ end }}')).toBe('y');
    expect(run('{{ if not .Config.off }}y{{ end }}')).toBe('y');
  });

  it('joins, replaces and ranges', () => {
    expect(run('{{ join .Categories "," }}')).toBe('1,2');
    expect(run(String.raw`{{ re_replace .Keywords "\b(\w)" "[$1]" }}`)).toBe('[b]ig [b]uck');
    expect(run('{{ range .Categories }}c[{{ . }}]=1&{{ end }}')).toBe('c[1]=1&c[2]=1&');
    expect(run('{{ range .Result.empty }}x{{ else }}none{{ end }}')).toBe('none');
  });

  it('trims beside {{- and -}}', () => {
    expect(run('a  {{- .Config.sort -}}  b')).toBe('aidb');
  });

  it('modifies what actions print, not the text around them', () => {
    expect(render('q={{ .Keywords }}&x=a b', variables, encodeURIComponent)).toBe(
      'q=big%20buck&x=a b',
    );
  });

  it('refuses what it does not support', () => {
    for (const source of [
      '{{ if .A }}x',
      '{{ end }}',
      '{{ .A | lower }}',
      '{{ printf "%s" .A }}',
      '{{ re_replace .A "(a+)+" "" }}',
      '{{ .A',
    ]) {
      expect(() => render(source, variables), source).toThrow(DefinitionError);
    }
  });
});
