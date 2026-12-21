import { describe, expect, it } from 'vitest';
import { decideNavigation } from './navigation.js';

const server = 'http://127.0.0.1:4848';

describe('decideNavigation', () => {
  it("keeps the server's own pages in the window", () => {
    expect(decideNavigation(server, 'http://127.0.0.1:4848/settings/import')).toBe('allow');
    expect(decideNavigation(server, 'http://127.0.0.1:4848/api/files/1?download=1')).toBe('allow');
  });

  it('opens other sites in the system browser', () => {
    expect(decideNavigation(server, 'https://www.themoviedb.org/movie/1')).toBe('external');
    expect(decideNavigation(server, 'http://localhost:4848/')).toBe('external');
    expect(decideNavigation(server, 'http://127.0.0.1:8080/')).toBe('external');
    expect(decideNavigation(server, 'mailto:someone@example.com')).toBe('external');
  });

  it('refuses other schemes and nonsense', () => {
    expect(decideNavigation(server, 'file:///C:/Windows/win.ini')).toBe('deny');
    expect(decideNavigation(server, 'javascript:alert(1)')).toBe('deny');
    expect(decideNavigation(server, 'not a url')).toBe('deny');
    expect(decideNavigation('', 'https://example.com')).toBe('deny');
  });
});
