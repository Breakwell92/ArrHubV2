import { DefinitionError } from './errors.js';
import { dotnetRegex, dotnetReplace, mayBacktrackBadly } from './regex.js';

/** A variable's value. Lists are for `.Categories`. */
export type Value = string | boolean | readonly string[] | undefined;
/** Variables by their full name, such as `.Config.sitelink` or `.Result.title`. */
export type Variables = ReadonlyMap<string, Value>;
/** Changes what an action prints, such as encoding it for a URL. Plain text is left as it is. */
export type Modifier = (text: string) => string;

type Expression =
  | { kind: 'variable'; name: string }
  | { kind: 'dot' }
  | { kind: 'literal'; value: string }
  | { kind: 'call'; name: string; args: Expression[] };

type Node =
  | { kind: 'text'; text: string }
  | { kind: 'print'; expression: Expression }
  | { kind: 'if'; condition: Expression; then: Node[]; otherwise: Node[] }
  | { kind: 'range'; list: Expression; body: Node[]; otherwise: Node[] };

const functions = new Set(['and', 'or', 'not', 'eq', 'ne', 'join', 're_replace', 'index', 'len']);

/**
 * A template in the subset of Go's syntax that Cardigann definitions use: `{{ .Name }}`, `if`,
 * `else`, `else if`, `range`, `end`, and the functions in `functions`. Pipes and `with` are not
 * supported.
 */
export class Template {
  readonly #nodes: Node[];

  constructor(source: string) {
    this.#nodes = parse(source);
  }

  render(variables: Variables, modifier?: Modifier): string {
    return renderNodes(this.#nodes, { variables, modifier, dot: undefined });
  }
}

const cache = new Map<string, Template>();

/** Templates are parsed once. */
export function template(source: string): Template {
  let found = cache.get(source);
  if (!found) {
    found = new Template(source);
    cache.set(source, found);
  }
  return found;
}

export const render = (source: string, variables: Variables, modifier?: Modifier): string =>
  template(source).render(variables, modifier);

// Parsing

interface Action {
  text: string;
}

function parse(source: string): Node[] {
  const pieces = split(source);
  let position = 0;

  const parseBlock = (stopAt: readonly string[]): { nodes: Node[]; stop: string } => {
    const nodes: Node[] = [];
    while (position < pieces.length) {
      const piece = pieces[position];
      position += 1;
      if (typeof piece === 'string') {
        if (piece !== '') nodes.push({ kind: 'text', text: piece });
        continue;
      }
      const { text } = piece as Action;
      const keyword = /^(if|else if|else|end|range)\b\s*/.exec(text);
      const word = keyword?.[1];
      if (word === 'end' || word === 'else' || word === 'else if') {
        if (!stopAt.includes(word)) throw new DefinitionError(`unexpected {{ ${text} }}`);
        return { nodes, stop: text };
      }
      const rest = text.slice(keyword?.[0].length ?? 0);
      if (word === 'if') nodes.push(parseIf(rest));
      else if (word === 'range') nodes.push(parseRange(rest));
      else nodes.push({ kind: 'print', expression: parseExpression(text) });
    }
    if (stopAt.length > 0) throw new DefinitionError('a template is missing its {{ end }}');
    return { nodes, stop: '' };
  };

  const parseIf = (condition: string): Node => {
    const then = parseBlock(['else', 'else if', 'end']);
    let otherwise: Node[] = [];
    if (then.stop.startsWith('else if')) {
      otherwise = [parseIf(then.stop.slice('else if'.length).trim())];
    } else if (then.stop === 'else') {
      otherwise = parseBlock(['end']).nodes;
    }
    return { kind: 'if', condition: parseExpression(condition), then: then.nodes, otherwise };
  };

  const parseRange = (list: string): Node => {
    const body = parseBlock(['else', 'end']);
    const otherwise = body.stop === 'else' ? parseBlock(['end']).nodes : [];
    return { kind: 'range', list: parseExpression(list), body: body.nodes, otherwise };
  };

  return parseBlock([]).nodes;
}

/** Text and actions, with `{{-` and `-}}` trimming the text beside them. */
function split(source: string): (string | Action)[] {
  const pieces: (string | Action)[] = [];
  let rest = source;
  let trimNext = false;
  while (rest.length > 0) {
    const start = rest.indexOf('{{');
    let text = start === -1 ? rest : rest.slice(0, start);
    if (trimNext) text = text.trimStart();
    if (start === -1) {
      pieces.push(text);
      break;
    }
    const end = findClose(rest, start + 2);
    if (end === -1) throw new DefinitionError('a template has {{ without }}');
    let inner = rest.slice(start + 2, end);
    if (inner.startsWith('-')) {
      text = text.trimEnd();
      inner = inner.slice(1);
    }
    trimNext = inner.endsWith('-');
    if (trimNext) inner = inner.slice(0, -1);
    pieces.push(text, { text: inner.trim() });
    rest = rest.slice(end + 2);
  }
  return pieces;
}

/** The `}}` that ends an action, skipping any inside quotes. */
function findClose(text: string, from: number): number {
  let quoted = false;
  for (let index = from; index < text.length - 1; index += 1) {
    const char = text.charAt(index);
    if (quoted && char === '\\') index += 1;
    else if (char === '"') quoted = !quoted;
    else if (!quoted && char === '}' && text.charAt(index + 1) === '}') return index;
  }
  return -1;
}

function parseExpression(text: string): Expression {
  const tokens = tokenize(text);
  let position = 0;

  const operand = (): Expression => {
    const token = tokens[position];
    position += 1;
    if (token === undefined) throw new DefinitionError(`{{ ${text} }} is missing a value`);
    if (token === '(') {
      const inner = command(')');
      if (tokens[position] !== ')') throw new DefinitionError(`{{ ${text} }} is missing a )`);
      position += 1;
      return inner;
    }
    if (token === '.') return { kind: 'dot' };
    if (token.startsWith('.')) return { kind: 'variable', name: token };
    if (token.startsWith('"')) return { kind: 'literal', value: unquote(token) };
    if (/^-?\d+(?:\.\d+)?$/.test(token)) return { kind: 'literal', value: token };
    if (token === 'true' || token === 'false') return { kind: 'literal', value: token };
    if (functions.has(token)) return { kind: 'call', name: token, args: [] };
    throw new DefinitionError(`{{ ${text} }} uses ${token}, which is not supported`);
  };

  const command = (end?: string): Expression => {
    const first = tokens[position];
    if (first !== undefined && functions.has(first)) {
      position += 1;
      const args: Expression[] = [];
      while (position < tokens.length && tokens[position] !== end) args.push(operand());
      return checkCall({ kind: 'call', name: first, args });
    }
    return operand();
  };

  const expression = command();
  if (position < tokens.length) {
    throw new DefinitionError(`{{ ${text} }} has more than one value, or a pipe`);
  }
  return expression;
}

function tokenize(text: string): string[] {
  const pattern = /\s*("(?:[^"\\]|\\.)*"|[()]|[^\s()"]+)/gy;
  const tokens: string[] = [];
  let end = 0;
  let match;
  while ((match = pattern.exec(text)) !== null) {
    tokens.push(match[1] ?? '');
    end = pattern.lastIndex;
  }
  if (text.slice(end).trim() !== '') {
    throw new DefinitionError(`{{ ${text} }} could not be read`);
  }
  return tokens;
}

// Only \" and \\ are escapes, so the patterns in definitions keep their backslashes.
const unquote = (token: string): string => token.slice(1, -1).replace(/\\(["\\])/g, '$1');

/** Checks the call's arguments, and its pattern now rather than when it runs. */
function checkCall(call: Expression & { kind: 'call' }): Expression {
  const counts: Readonly<Record<string, [number, number]>> = {
    and: [1, 9],
    or: [1, 9],
    not: [1, 1],
    eq: [2, 9],
    ne: [2, 2],
    join: [2, 2],
    re_replace: [3, 3],
    index: [2, 2],
    len: [1, 1],
  };
  const [least, most] = counts[call.name] ?? [0, 0];
  if (call.args.length < least || call.args.length > most) {
    throw new DefinitionError(`${call.name} has the wrong number of arguments`);
  }
  const pattern = call.name === 're_replace' ? call.args[1] : undefined;
  if (pattern?.kind === 'literal') compilePattern(pattern.value);
  return call;
}

const patterns = new Map<string, RegExp>();

/** Compiles a pattern once, refusing those that could take exponential time. */
export function compilePattern(pattern: string): RegExp {
  let regex = patterns.get(pattern);
  if (!regex) {
    if (mayBacktrackBadly(pattern)) {
      throw new DefinitionError(
        `the pattern ${JSON.stringify(pattern)} nests repeats, which can be very slow`,
      );
    }
    regex = dotnetRegex(pattern, true);
    patterns.set(pattern, regex);
  }
  return regex;
}

// Rendering

interface Scope {
  variables: Variables;
  modifier: Modifier | undefined;
  dot: Value;
}

function renderNodes(nodes: readonly Node[], scope: Scope): string {
  let out = '';
  for (const node of nodes) {
    switch (node.kind) {
      case 'text':
        out += node.text;
        break;
      case 'print': {
        const text = toText(evaluate(node.expression, scope));
        out += scope.modifier ? scope.modifier(text) : text;
        break;
      }
      case 'if':
        out += renderNodes(
          isTrue(evaluate(node.condition, scope)) ? node.then : node.otherwise,
          scope,
        );
        break;
      case 'range': {
        const list = evaluate(node.list, scope);
        const items = typeof list === 'string' || list === undefined || list === false ? [] : list;
        if (items === true || items.length === 0) {
          out += renderNodes(node.otherwise, scope);
        } else {
          for (const item of items) out += renderNodes(node.body, { ...scope, dot: item });
        }
        break;
      }
    }
  }
  return out;
}

function evaluate(expression: Expression, scope: Scope): Value {
  switch (expression.kind) {
    case 'variable':
      return scope.variables.get(expression.name);
    case 'dot':
      return scope.dot;
    case 'literal':
      return expression.value;
    case 'call':
      return call(expression.name, expression.args, scope);
  }
}

function call(name: string, args: readonly Expression[], scope: Scope): Value {
  const value = (index: number) => {
    const arg = args[index];
    return arg === undefined ? undefined : evaluate(arg, scope);
  };
  switch (name) {
    case 'and': {
      let last: Value;
      for (const arg of args) {
        last = evaluate(arg, scope);
        if (!isTrue(last)) return last;
      }
      return last;
    }
    case 'or': {
      let last: Value;
      for (const arg of args) {
        last = evaluate(arg, scope);
        if (isTrue(last)) return last;
      }
      return last;
    }
    case 'not':
      return !isTrue(value(0));
    case 'eq': {
      const first = toText(value(0));
      return args.slice(1).some((arg) => toText(evaluate(arg, scope)) === first);
    }
    case 'ne':
      return toText(value(0)) !== toText(value(1));
    case 'join': {
      const list = value(0);
      const items = Array.isArray(list) ? list : list === undefined ? [] : [toText(list)];
      return items.join(toText(value(1)));
    }
    case 're_replace':
      return dotnetReplace(toText(value(0)), compilePattern(toText(value(1))), toText(value(2)));
    case 'index': {
      const list = value(0);
      return Array.isArray(list)
        ? (list as readonly string[])[Number(toText(value(1)))]
        : undefined;
    }
    case 'len': {
      const list = value(0);
      return String(Array.isArray(list) ? list.length : toText(list).length);
    }
    default:
      throw new DefinitionError(`${name} is not supported`);
  }
}

/** As Go decides: empty text, false, nothing and an empty list are false. */
export const isTrue = (value: Value): boolean =>
  Array.isArray(value) ? value.length > 0 : value !== undefined && value !== false && value !== '';

export function toText(value: Value): string {
  if (value === undefined || value === false) return '';
  if (value === true) return 'True';
  return Array.isArray(value) ? value.join(' ') : (value as string);
}
