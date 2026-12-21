import { describe, expect, it } from 'vitest';
import { createProgressParser } from './progress.js';

const block = (microseconds: string, progress = 'continue') =>
  `frame=10\nfps=25.0\nout_time_us=${microseconds}\nout_time_ms=${microseconds}\nout_time=00:00:01.000000\nspeed=2x\nprogress=${progress}\n`;

describe('createProgressParser', () => {
  it('reports how far ffmpeg has got against the running time', () => {
    const seen: number[] = [];
    const read = createProgressParser(100, (fraction) => seen.push(fraction));
    read(block('N/A'));
    read(block('25000000'));
    read(block('50000000'));
    read(block('100000000'));
    read(block('100000000', 'end'));
    expect(seen).toEqual([0.25, 0.5, 0.999, 1]);
  });

  it('copes with text split anywhere, and Windows line ends', () => {
    const seen: number[] = [];
    const read = createProgressParser(10, (fraction) => seen.push(fraction));
    const text = block('5000000').replace(/\n/g, '\r\n');
    for (const character of text) read(character);
    expect(seen).toEqual([0.5]);
  });

  it('reads older builds that only have out_time_ms', () => {
    const seen: number[] = [];
    const read = createProgressParser(4, (fraction) => seen.push(fraction));
    read('out_time_ms=1000000\nprogress=continue\n');
    expect(seen).toEqual([0.25]);
  });

  it('says nothing until the end without a running time', () => {
    const seen: number[] = [];
    const read = createProgressParser(0, (fraction) => seen.push(fraction));
    read(block('5000000'));
    read('progress=end\n');
    expect(seen).toEqual([1]);
  });

  it('never goes below 0', () => {
    const seen: number[] = [];
    const read = createProgressParser(10, (fraction) => seen.push(fraction));
    read('out_time_us=-23000\n');
    expect(seen).toEqual([0]);
  });
});
