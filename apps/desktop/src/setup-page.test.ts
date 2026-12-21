import { describe, expect, it } from 'vitest';
import { webPages } from './server.js';
import { setupPageHtml, unreachablePageHtml } from './setup-page.js';

describe('setupPageHtml', () => {
  const html = setupPageHtml();

  it('offers both first-run choices', () => {
    expect(html).toContain("Use a server that's already running");
    expect(html).toContain('Install ArrHub on this computer');
  });

  it('hands adopt mode to existing web UI screens', () => {
    const pages = [...html.matchAll(/data-page="(\w+)"/g)].map(([, page]) => page);
    expect(pages.sort()).toEqual(Object.keys(webPages).sort());
  });

  it('allows no outside content', () => {
    expect(html).toContain("default-src 'none'");
    expect(html).not.toMatch(/src="http/);
  });
});

describe('unreachablePageHtml', () => {
  it('retries the server and escapes its address', () => {
    const html = unreachablePageHtml('http://nas:4848/"><script>', 7);
    expect(html).toContain('content="7;url=http://nas:4848/&#34;&#62;&#60;script&#62;"');
    expect(html).not.toContain('"><script>');
  });
});
