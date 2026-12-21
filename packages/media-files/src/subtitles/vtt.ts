// SRT timings use a comma before the milliseconds, and WebVTT a full stop.
const srtTiming =
  /^(\s*\d{1,2}:\d{2}:\d{2})[,.](\d{1,3})(\s*-->\s*)(\d{1,2}:\d{2}:\d{2})[,.](\d{1,3})(.*)$/;

const padMs = (ms: string) => ms.padEnd(3, '0');

/** Text from a subtitle file: UTF-8, else Windows-1252, which older SRT files often are. */
export const decodeSubtitle = (bytes: Uint8Array): string => {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes).replace(/^\uFEFF/, '');
  } catch {
    return new TextDecoder('windows-1252').decode(bytes);
  }
};

/** Turns SRT into WebVTT, which browsers show in a `<track>`. */
export const srtToVtt = (srt: string): string => {
  const lines = srt
    .replace(/^\uFEFF/, '')
    .replace(/\r\n?/g, '\n')
    .split('\n');
  const body = lines.map((line) => {
    const match = srtTiming.exec(line);
    if (!match) return line;
    const [, start = '', startMs = '', arrow = '', end = '', endMs = '', rest = ''] = match;
    return `${start.trim()}.${padMs(startMs)}${arrow}${end}.${padMs(endMs)}${rest}`;
  });
  return `WEBVTT\n\n${body.join('\n').trim()}\n`;
};

/** A sidecar's text as WebVTT. A WebVTT file is kept as it is. */
export const toVtt = (bytes: Uint8Array, extension: string): string => {
  const text = decodeSubtitle(bytes);
  if (extension.toLowerCase() === '.vtt') return text.replace(/\r\n?/g, '\n');
  return srtToVtt(text);
};
