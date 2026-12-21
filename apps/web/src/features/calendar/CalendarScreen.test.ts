import type { CalendarEntry, EpisodeId, TitleId } from '@arrhub/contracts';
import { flushPromises, mount } from '@vue/test-utils';
import { createPinia } from 'pinia';
import { afterEach, beforeEach, describe, expect, it, type MockInstance, vi } from 'vitest';
import { createMemoryHistory, RouterView } from 'vue-router';
import { api } from '@/api';
import { createAppRouter } from '@/router';

const titleId = (number: number) =>
  `00000000-0000-4000-8000-${String(number).padStart(12, '0')}` as TitleId;
const episodeId = (number: number) =>
  `00000000-0000-4000-9000-${String(number).padStart(12, '0')}` as EpisodeId;

const episode = (
  date: string,
  status: CalendarEntry['status'],
  number: number,
  more: Partial<CalendarEntry> = {},
): CalendarEntry => ({
  titleId: titleId(5),
  titleName: 'Severance',
  mediaType: 'series',
  date,
  status,
  episode: {
    id: episodeId(number),
    seasonNumber: 2,
    episodeNumber: number,
    title: `Part ${String(number)}`,
  },
  ...more,
});

const film = (date: string, status: CalendarEntry['status']): CalendarEntry => ({
  titleId: titleId(4),
  titleName: 'A Film Out Next Week',
  mediaType: 'film',
  date,
  status,
});

// Monday 21 December 2026 is today.
const entries: CalendarEntry[] = [
  episode('2026-12-14', 'downloaded', 1),
  episode('2026-12-18', 'missing', 2),
  episode('2026-12-21', 'missing', 3),
  {
    ...episode('2026-12-21', 'downloaded', 9),
    titleId: titleId(8),
    titleName: 'Dandadan',
    mediaType: 'anime',
  },
  episode('2026-12-22', 'upcoming', 4),
  film('2026-12-28', 'upcoming'),
  episode('2027-01-20', 'upcoming', 5),
];

let calendarList: MockInstance<typeof api.calendar.list>;
let unmount: () => void;

const setWide = (wide: boolean) => {
  vi.stubGlobal('matchMedia', (query: string) =>
    Object.assign(new EventTarget(), {
      matches: wide && query.includes('min-width'),
      media: query,
    }),
  );
};

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(2026, 11, 21, 10));
  localStorage.clear();
  vi.spyOn(api, 'subscribe').mockReturnValue(() => undefined);
  vi.spyOn(api.attention, 'list').mockResolvedValue({ items: [], total: 0 });
  vi.spyOn(api.library, 'list').mockResolvedValue({ items: [], total: 0 });
  calendarList = vi.spyOn(api.calendar, 'list').mockImplementation(({ query }) => {
    const items = entries.filter(({ date }) => date >= query.from && date <= query.to);
    return Promise.resolve({ items, total: items.length });
  });
});
afterEach(() => {
  unmount();
  document.body.innerHTML = '';
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const open = async (path = '/calendar') => {
  const router = createAppRouter(createMemoryHistory());
  await router.push(path);
  const wrapper = mount(RouterView, {
    global: { plugins: [createPinia(), router] },
    attachTo: document.body,
  });
  unmount = () => {
    wrapper.unmount();
  };
  await flushPromises();
  return { wrapper, router };
};

const lastQuery = () => calendarList.mock.lastCall?.[0].query;
const day = (date: string) => {
  const element = document.querySelector(`[data-day="${date}"]`);
  if (!element) throw new Error(`no day ${date}`);
  return element as HTMLElement;
};
const headings = () =>
  [...document.querySelectorAll('[data-day] h2')].map((heading) =>
    heading.textContent.replace(/\s+/g, ' ').trim(),
  );
const button = (name: string) => {
  const found = [...document.querySelectorAll('button')].find(
    (element) => element.getAttribute('aria-label') === name || element.textContent.trim() === name,
  );
  if (!found) throw new Error(`no button ${name}`);
  return found;
};

describe('on a phone', () => {
  beforeEach(() => {
    setWide(false);
  });

  it('lists days from two weeks back, with today and tomorrow named', async () => {
    const scroll = vi.fn();
    Element.prototype.scrollIntoView = scroll;
    await open();
    expect(lastQuery()).toMatchObject({ from: '2026-12-07', to: '2027-01-18' });
    expect(headings()[0]).toMatch(/^Monday,? 14 December|^Monday,? December 14/);
    expect(headings().slice(2, 4)).toEqual([
      expect.stringMatching(/^Today/),
      expect.stringMatching(/^Tomorrow/),
    ]);
    // It opens at today, with the days before above it.
    expect(scroll).toHaveBeenCalledOnce();
    expect(scroll.mock.contexts[0]).toBe(day('2026-12-21'));

    const today = day('2026-12-21');
    const links = [...today.querySelectorAll('a')];
    expect(links.map((link) => link.getAttribute('aria-label'))).toEqual([
      'Dandadan, S02E09 · Part 9, Downloaded',
      'Severance, S02E03 · Part 3, Missing',
    ]);
    expect(links[1]?.getAttribute('href')).toBe(`/library/${titleId(5)}`);
    expect(day('2026-12-28').textContent).toContain('Release');
    expect(day('2026-12-28').textContent).toContain('Upcoming');
    // No view switch on a phone, even if the address asks for one.
    expect(document.querySelector('[aria-label="View"]')).toBeNull();
  });

  it('says when nothing comes out today, and reaches further on request', async () => {
    calendarList.mockImplementation(({ query }) => {
      const items = entries.filter(
        ({ date }) => date !== '2026-12-21' && date >= query.from && date <= query.to,
      );
      return Promise.resolve({ items, total: items.length });
    });
    await open('/calendar?view=month');
    expect(day('2026-12-21').textContent).toContain('Nothing comes out today');
    expect(document.querySelector('[data-day="2027-01-20"]')).toBeNull();

    button('Show later').click();
    await flushPromises();
    expect(lastQuery()).toMatchObject({ from: '2026-12-07', to: '2027-02-15' });
    expect(day('2027-01-20').textContent).toContain('Severance');

    button('Show earlier').click();
    await flushPromises();
    expect(lastQuery()).toMatchObject({ from: '2026-11-23', to: '2027-02-15' });
  });

  it('reads every page of a busy range', async () => {
    const many = Array.from({ length: 250 }, (_, index) =>
      episode('2026-12-22', 'upcoming', index + 1),
    );
    calendarList.mockImplementation(({ query }) => {
      const { page = 1, pageSize = 50 } = query;
      const start = (page - 1) * pageSize;
      return Promise.resolve({
        items: many.slice(start, start + pageSize),
        total: many.length,
      });
    });
    await open();
    expect(calendarList).toHaveBeenCalledTimes(2);
    expect(day('2026-12-22').querySelectorAll('a')).toHaveLength(250);
  });

  it('offers to try again when it fails', async () => {
    calendarList.mockRejectedValueOnce(new Error('offline'));
    await open();
    expect(document.body.textContent).toContain("The calendar didn't load");
    button('Try again').click();
    await flushPromises();
    expect(day('2026-12-21').querySelectorAll('a')).toHaveLength(2);
  });
});

describe('on a wider screen', () => {
  beforeEach(() => {
    setWide(true);
  });

  it('shows this week, and moves by a week', async () => {
    const { router } = await open();
    const columns = [...document.querySelectorAll('[aria-label="Week"] > li')];
    expect(columns).toHaveLength(7);
    expect(lastQuery()).toMatchObject({ from: columns[0]?.getAttribute('data-day') });
    expect(day('2026-12-21').getAttribute('aria-current')).toBe('date');
    expect(day('2026-12-22').textContent).toContain('S02E04');
    expect(button('Today').disabled).toBe(true);

    button('Next week').click();
    await flushPromises();
    expect(router.currentRoute.value.query).toEqual({ date: '2026-12-28' });
    expect(day('2026-12-28').textContent).toContain('A Film Out Next Week');
    expect(button('Today').disabled).toBe(false);

    button('Today').click();
    await flushPromises();
    expect(router.currentRoute.value.query).toEqual({});
  });

  it('shows a month, and opens the week of a busy day', async () => {
    const busy = Array.from({ length: 5 }, (_, index) =>
      episode('2026-12-23', 'upcoming', index + 10),
    );
    calendarList.mockImplementation(({ query }) => {
      const items = [...entries, ...busy].filter(
        ({ date }) => date >= query.from && date <= query.to,
      );
      return Promise.resolve({ items, total: items.length });
    });
    const { router } = await open('/calendar?view=month');
    expect(document.querySelector('[data-testid="period"]')?.textContent).toMatch(/December 2026/);
    expect(document.querySelectorAll('table[aria-label="Month"] tbody tr')).toHaveLength(5);
    expect(day('2026-12-18').querySelector('a')?.getAttribute('aria-label')).toBe(
      'Severance, S02E02 · Part 2, Missing',
    );
    expect(day('2026-12-23').querySelectorAll('a')).toHaveLength(3);

    button('Next month').click();
    await flushPromises();
    expect(router.currentRoute.value.query).toMatchObject({ view: 'month', date: '2027-01-01' });
    expect(day('2027-01-20').textContent).toContain('Severance');

    button('Previous month').click();
    await flushPromises();
    button('2 more').click();
    await flushPromises();
    expect(router.currentRoute.value.query).toEqual({ view: 'week', date: '2026-12-23' });
    expect(day('2026-12-23').querySelectorAll('a')).toHaveLength(5);
  });

  it('switches to the agenda', async () => {
    const { router } = await open();
    const agenda = [...document.querySelectorAll('[aria-label="View"] button')].find(
      (element) => element.textContent.trim() === 'Agenda',
    );
    (agenda as HTMLButtonElement).click();
    await flushPromises();
    expect(router.currentRoute.value.query).toEqual({ view: 'agenda' });
    expect(headings()).toContainEqual(expect.stringMatching(/^Today/));
  });
});
