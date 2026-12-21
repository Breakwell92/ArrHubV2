import { describe, expect, it } from 'vitest';
import { decodeSubtitle, srtToVtt, toVtt } from './vtt.js';

const srt =
  '\uFEFF1\r\n00:00:01,500 --> 00:00:04,25\r\nHello\r\n\r\n2\r\n00:01:00,000 --> 00:01:02,000 X1:0\r\nAgain\r\n';

describe('srtToVtt', () => {
  it('adds the header and writes timings with a full stop', () => {
    expect(srtToVtt(srt)).toBe(
      'WEBVTT\n\n1\n00:00:01.500 --> 00:00:04.250\nHello\n\n2\n00:01:00.000 --> 00:01:02.000 X1:0\nAgain\n',
    );
  });
});

describe('toVtt', () => {
  it('keeps WebVTT as it is', () => {
    const vtt = 'WEBVTT\r\n\r\n00:01.000 --> 00:02.000\r\nHi\r\n';
    expect(toVtt(new TextEncoder().encode(vtt), '.VTT')).toBe(
      'WEBVTT\n\n00:01.000 --> 00:02.000\nHi\n',
    );
  });
});

describe('decodeSubtitle', () => {
  it('reads Windows-1252 when the bytes are not UTF-8', () => {
    expect(decodeSubtitle(new Uint8Array([0x63, 0x61, 0x66, 0xe9]))).toBe('café');
    expect(decodeSubtitle(new TextEncoder().encode('café'))).toBe('café');
  });
});
