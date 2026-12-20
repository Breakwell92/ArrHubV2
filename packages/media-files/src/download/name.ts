/**
 * A file name any phone or computer will save: no folders, control characters or characters
 * Windows refuses, and no dots or spaces at the ends.
 */
export const cleanFileName = (name: string): string => {
  const cleaned = name
    .normalize('NFC')
    // eslint-disable-next-line no-control-regex -- control characters are what it removes
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .replace(/[/\\:*?"<>|]/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/^[\s.]+|[\s.]+$/g, '');
  return cleaned === '' ? 'video' : cleaned;
};

// RFC 8187 lets only these through unescaped. encodeURIComponent also leaves ' ( ) * and !.
const encode = (text: string) =>
  encodeURIComponent(text).replace(
    /['()*!]/g,
    (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`,
  );

/**
 * Content-Disposition for a download, as RFC 6266 has it: a plain ASCII `filename` for old
 * clients, and `filename*` with the real name when it isn't plain ASCII.
 */
export const contentDisposition = (fileName: string): string => {
  const name = cleanFileName(fileName);
  const ascii = name
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^\x20-\x7e]/g, '_');
  const header = `attachment; filename="${ascii}"`;
  return ascii === name ? header : `${header}; filename*=UTF-8''${encode(name)}`;
};
