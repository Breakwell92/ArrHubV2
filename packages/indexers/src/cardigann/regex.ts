import { DefinitionError } from './errors.js';

// Definitions are written for .NET, where \w, \b and \d know every script. JavaScript's only know
// ASCII, so these stand in for them.
const word = String.raw`\p{L}\p{Mn}\p{Nd}\p{Pc}`;
const boundary = String.raw`(?:(?<=[${word}])(?![${word}])|(?<![${word}])(?=[${word}]))`;
const notBoundary = String.raw`(?:(?<=[${word}])(?=[${word}])|(?<![${word}])(?![${word}]))`;

// .NET's named blocks. Others can be added as definitions need them.
const blocks: Readonly<Record<string, string>> = {
  IsBasicLatin: String.raw`\u0000-\u007F`,
  IsCyrillic: String.raw`\u0400-\u04FF`,
  IsCJKUnifiedIdeographs: String.raw`\u4E00-\u9FFF`,
  IsHiragana: String.raw`\u3040-\u309F`,
  IsKatakana: String.raw`\u30A0-\u30FF`,
};

const syntaxCharacters = new Set('^$\\.*+?()[]{}|/');
const keptEscapes = new Set('tnrfv0xuc123456789k');

/**
 * A .NET pattern, as Cardigann definitions write them, as a JavaScript one with the `u` flag.
 * Throws a `DefinitionError` for what it can't translate, rather than match differently.
 */
export function dotnetRegex(pattern: string, global = false): RegExp {
  let flags = global ? 'gu' : 'u';
  let rest = pattern;
  const options = /^\(\?([a-z]+)\)/.exec(rest);
  if (options) {
    for (const option of options[1] ?? '') {
      if (!'ims'.includes(option)) throw unsupported(pattern, `the option ${option}`);
      if (!flags.includes(option)) flags += option;
    }
    rest = rest.slice(options[0].length);
  }
  try {
    return new RegExp(translate(rest, pattern), flags);
  } catch (error) {
    if (error instanceof DefinitionError) throw error;
    throw new DefinitionError(`the pattern ${JSON.stringify(pattern)} is not valid`);
  }
}

function translate(source: string, pattern: string): string {
  let out = '';
  let index = 0;
  while (index < source.length) {
    const char = source.charAt(index);
    if (char === '\\') {
      const [text, length] = escape(source, index, false, pattern);
      out += text;
      index += length;
    } else if (char === '[') {
      const [text, length] = characterClass(source, index, pattern);
      out += text;
      index += length;
    } else if (char === '(') {
      const [text, length] = groupStart(source, index, pattern);
      out += text;
      index += length;
    } else if (char === '{') {
      // .NET reads a brace that doesn't start a quantifier as itself. JavaScript refuses it.
      const quantifier = /^\{\d+(?:,\d*)?\}/.exec(source.slice(index))?.[0];
      out += quantifier ?? '\\{';
      index += quantifier?.length ?? 1;
    } else if (char === '}' || char === ']') {
      out += `\\${char}`;
      index += 1;
    } else {
      out += char;
      index += 1;
    }
  }
  return out;
}

/** An escape, as [text, length]. In a class, `\w` comes back without its brackets. */
function escape(
  source: string,
  index: number,
  inClass: boolean,
  pattern: string,
): [string, number] {
  const next = source.charAt(index + 1);
  if (next === '') throw unsupported(pattern, 'a trailing backslash');
  if (next === 'p' || next === 'P') {
    const name = /^\{(\w+)\}/.exec(source.slice(index + 2))?.[1];
    if (!name) throw unsupported(pattern, String.raw`\p without a name`);
    const length = name.length + 4;
    const block = blocks[name];
    if (name.startsWith('Is') && !block) throw unsupported(pattern, `the block ${name}`);
    const body = block ?? `\\p{${name}}`;
    if (next === 'P') {
      if (inClass) throw unsupported(pattern, String.raw`\P in a character class`);
      return [block ? `[^${body}]` : `\\P{${name}}`, length];
    }
    return [inClass || !block ? body : `[${body}]`, length];
  }
  switch (next) {
    case 'w':
      return [inClass ? word : `[${word}]`, 2];
    case 'W':
      // A class with \W in it is written as an alternative instead. See characterClass.
      return [inClass ? '' : `[^${word}]`, 2];
    case 'b':
      return [inClass ? String.raw`\x08` : boundary, 2];
    case 'B':
      if (inClass) throw unsupported(pattern, String.raw`\B in a character class`);
      return [notBoundary, 2];
    case 'A':
      return ['^', 2];
    case 'z':
    case 'Z':
      return ['$', 2];
    case 'd':
    case 'D':
    case 's':
    case 'S':
      return [`\\${next}`, 2];
    default:
      break;
  }
  if (keptEscapes.has(next)) return [`\\${next}`, 2];
  if (/[a-z]/i.test(next)) throw unsupported(pattern, `\\${next}`);
  // JavaScript only takes an escaped symbol when the symbol means something.
  if (syntaxCharacters.has(next) || (inClass && next === '-')) return [`\\${next}`, 2];
  return [next, 2];
}

function characterClass(source: string, start: number, pattern: string): [string, number] {
  let index = start + 1;
  const negated = source.charAt(index) === '^';
  if (negated) index += 1;
  let body = '';
  let hasNotWord = false;
  let first = true;
  while (index < source.length) {
    const char = source.charAt(index);
    if (char === ']' && !first) {
      index += 1;
      if (!hasNotWord) return [`[${negated ? '^' : ''}${body}]`, index - start];
      if (negated) throw unsupported(pattern, String.raw`\W in a negated class`);
      const others = body === '' ? '' : `[${body}]|`;
      return [`(?:${others}[^${word}])`, index - start];
    }
    first = false;
    if (char === '\\') {
      if (source.charAt(index + 1) === 'W') hasNotWord = true;
      const [text, length] = escape(source, index, true, pattern);
      body += text;
      index += length;
    } else if (char === '-' && source.charAt(index + 1) === '[') {
      throw unsupported(pattern, 'class subtraction');
    } else if (char === ']' || char === '[') {
      body += `\\${char}`;
      index += 1;
    } else {
      body += char;
      index += 1;
    }
  }
  throw new DefinitionError(`the pattern ${JSON.stringify(pattern)} has an unclosed [`);
}

function groupStart(source: string, index: number, pattern: string): [string, number] {
  const rest = source.slice(index);
  if (!rest.startsWith('(?')) return ['(', 1];
  const kind = /^\(\?(?::|=|!|<=|<!|<\w+>|'\w+')/.exec(rest)?.[0];
  if (kind?.startsWith("(?'")) return [`(?<${kind.slice(3, -1)}>`, kind.length];
  if (kind) return [kind, kind.length];
  const comment = /^\(\?#[^)]*\)/.exec(rest)?.[0];
  if (comment) return ['', comment.length];
  throw unsupported(pattern, `the group ${rest.slice(0, 4)}`);
}

const unsupported = (pattern: string, what: string) =>
  new DefinitionError(
    `the pattern ${JSON.stringify(pattern)} uses ${what}, which is not supported`,
  );

/**
 * Whether a quantified group holds a quantifier that has no limit, as in `(a+)+`. Such patterns
 * can take exponential time on text that almost matches, and the text comes from the site.
 */
export function mayBacktrackBadly(pattern: string): boolean {
  // For each open group, whether it holds an unlimited quantifier so far.
  const open: boolean[] = [];
  let index = 0;
  let lastGroupUnlimited = false;
  while (index < pattern.length) {
    const char = pattern.charAt(index);
    if (char === '\\') {
      index += 2;
      lastGroupUnlimited = false;
      continue;
    }
    if (char === '[') {
      const end = classEnd(pattern, index);
      index = end;
      lastGroupUnlimited = false;
      continue;
    }
    const unlimited =
      char === '*' || char === '+' || /^\{\d+,\}/.test(pattern.slice(index, index + 12));
    if (unlimited) {
      if (lastGroupUnlimited) return true;
      if (open.length > 0) open[open.length - 1] = true;
    }
    if (char === '(') open.push(false);
    if (char === ')') {
      lastGroupUnlimited = open.pop() ?? false;
      if (lastGroupUnlimited && open.length > 0) open[open.length - 1] = true;
      index += 1;
      continue;
    }
    if (!unlimited) lastGroupUnlimited = false;
    index += 1;
  }
  return false;
}

function classEnd(pattern: string, start: number): number {
  let index = start + 1;
  if (pattern.charAt(index) === '^') index += 1;
  if (pattern.charAt(index) === ']') index += 1;
  while (index < pattern.length && pattern.charAt(index) !== ']') {
    index += pattern.charAt(index) === '\\' ? 2 : 1;
  }
  return index + 1;
}

/**
 * Replaces every match, reading the replacement as .NET does: `$1`, `${1}`, `${name}`, `$0` and
 * `$&` for the whole match, and `$$` for a dollar sign. Groups that didn't match give nothing.
 */
export function dotnetReplace(text: string, regex: RegExp, replacement: string): string {
  const global = regex.global ? regex : new RegExp(regex.source, `${regex.flags}g`);
  return text.replace(global, (...args: unknown[]) => {
    // The match and its groups come before the offset, which is the first number.
    const groups = args.slice(
      0,
      args.findIndex((arg) => typeof arg === 'number'),
    ) as (string | undefined)[];
    const named = args.at(-1);
    const names = typeof named === 'object' && named !== null ? named : {};
    return expand(replacement, groups, names as Record<string, string | undefined>);
  });
}

function expand(
  replacement: string,
  groups: readonly (string | undefined)[],
  named: Record<string, string | undefined>,
): string {
  let out = '';
  let index = 0;
  while (index < replacement.length) {
    const char = replacement.charAt(index);
    if (char !== '$') {
      out += char;
      index += 1;
      continue;
    }
    const rest = replacement.slice(index + 1);
    if (rest.startsWith('$')) {
      out += '$';
      index += 2;
    } else if (rest.startsWith('&')) {
      out += groups[0] ?? '';
      index += 2;
    } else if (/^\{\w+\}/.test(rest)) {
      const name = rest.slice(1, rest.indexOf('}'));
      const value = /^\d+$/.test(name) ? groups[Number(name)] : named[name];
      out += value ?? '';
      index += name.length + 3;
    } else if (/^\d/.test(rest)) {
      // The longest run of digits that names a group, as .NET reads it.
      const digits = /^\d+/.exec(rest)?.[0] ?? '';
      let length = digits.length;
      while (length > 1 && Number(digits.slice(0, length)) >= groups.length) length -= 1;
      const number = Number(digits.slice(0, length));
      if (number < groups.length) {
        out += groups[number] ?? '';
        index += length + 1;
      } else {
        out += '$';
        index += 1;
      }
    } else {
      out += '$';
      index += 1;
    }
  }
  return out;
}
