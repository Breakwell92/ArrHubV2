import { describe, expect, it } from 'vitest';
import { holds, sectionFor } from './client.js';

const section = (id: string, ...folders: string[]) => ({ id, title: id, type: 'movie', folders });

describe('sectionFor', () => {
  it('picks the deepest library folder that holds the path', () => {
    const sections = [section('all', '/media'), section('films', '/media/Films/')];
    expect(sectionFor(sections, '/media/Films/Apex (2026)')?.id).toBe('films');
    expect(sectionFor(sections, '/media/TV')?.id).toBe('all');
    expect(sectionFor(sections, '/mediaX')).toBeUndefined();
  });

  it('matches a Windows folder whatever its case or slash', () => {
    expect(sectionFor([section('3', 'd:\\Media')], 'D:/Media/Apex (2026)')?.id).toBe('3');
    expect(holds('C:\\', 'c:\\Films')).toBe(true);
  });

  it('keeps case on other paths', () => {
    expect(holds('/media/films', '/media/Films/Apex')).toBe(false);
  });
});
