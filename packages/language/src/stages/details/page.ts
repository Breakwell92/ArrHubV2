/** The most description text kept for later stages. */
export const maxDescriptionLength = 4000;

/**
 * The plain text of a details page's description. Comments are cut off, since anyone can write
 * there. A JSON answer, such as apibay's, gives its `descr` or `description`.
 */
export function readDescription(body: string): string {
  const json = readJson(body);
  if (json !== undefined) return tidy(json);
  let html = body;
  const comments = /<[a-z][^>]*\b(?:id|class)\s*=\s*["'][^"']*comment/i.exec(html);
  if (comments) html = html.slice(0, comments.index);
  const start =
    /<[a-z][^>]*\b(?:id|class)\s*=\s*["'][^"']*(?:description|\bnfo\b|details)/i.exec(html) ??
    /<body[^>]*>/i.exec(html);
  if (start) html = html.slice(start.index);
  return tidy(toText(html));
}

function readJson(body: string): string | undefined {
  if (!body.trimStart().startsWith('{')) return undefined;
  try {
    const value: unknown = JSON.parse(body);
    if (typeof value !== 'object' || value === null) return '';
    const record = value as Record<string, unknown>;
    const text = record.descr ?? record.description;
    return typeof text === 'string' ? text : '';
  } catch {
    return undefined;
  }
}

function toText(html: string): string {
  return decodeEntities(
    html
      .replace(/<(script|style)\b[\s\S]*?<\/\1\s*>/gi, '')
      .replace(/<!--[\s\S]*?-->/g, '')
      // Tech specs that are labelled only by a title, as on YTS.
      .replace(
        /<[a-z][^>]*\btitle\s*=\s*["'](audio|language|subtitles?)["'][^>]*>(?:\s*<[^>]+>)*\s*/gi,
        '\n$1: ',
      )
      // A label beside its value.
      .replace(/<\/(dt|th|td)\s*>\s*<(dd|td)\b[^>]*>\s*/gi, ': ')
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<\/?(p|div|li|tr|pre|h[1-6]|dd|dt|table|ul|ol|section|article)\b[^>]*>/gi, '\n')
      .replace(/<[^>]*>/g, ''),
  );
}

const named: Readonly<Record<string, string>> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
};

function decodeEntities(text: string): string {
  return text.replace(/&(#x[\da-f]+|#\d+|[a-z]+);/gi, (entity, name: string) => {
    if (name.startsWith('#')) {
      const code =
        name[1] === 'x' || name[1] === 'X' ? parseInt(name.slice(2), 16) : Number(name.slice(1));
      return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : entity;
    }
    return named[name.toLowerCase()] ?? entity;
  });
}

function tidy(text: string): string {
  return text
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((line) => line.replace(/[ \t\u00a0]+/g, ' ').trim())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}
