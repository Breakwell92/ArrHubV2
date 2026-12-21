import { createMockApi, type MockApi } from '@arrhub/contracts/mock';
import { flushPromises, mount } from '@vue/test-utils';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { createPinia } from 'pinia';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createMemoryHistory, RouterView } from 'vue-router';
import { api } from '@/api';
import { createAppRouter } from '@/router';

/** Answers the app's API from the contract's mock server in each test, with fresh data. */
const server = setupServer();
let mock: MockApi | undefined;
let unmount: (() => void) | undefined;
beforeEach(() => {
  localStorage.clear();
  vi.spyOn(api, 'subscribe').mockReturnValue(() => undefined);
  mock = createMockApi({ tickMs: 0 });
  server.listen({ onUnhandledFrame: 'error' });
  server.resetHandlers(...mock.handlers);
});
afterEach(() => {
  unmount?.();
  unmount = undefined;
  mock?.stop();
  server.close();
  document.body.innerHTML = '';
});

const openPage = async () => {
  const router = createAppRouter(createMemoryHistory());
  await router.push('/settings/backup');
  const wrapper = mount(RouterView, {
    global: { plugins: [createPinia(), router] },
    attachTo: document.body,
  });
  unmount = () => {
    wrapper.unmount();
  };
  await vi.waitFor(() => {
    if (wrapper.findAll('[data-backup]').length === 0) throw new Error('not yet');
  });
  return wrapper;
};

/** The dialog renders outside the page, in the body. */
const inDialog = (selector: string) => document.body.querySelector(selector);
const passphraseField = () => document.body.querySelector<HTMLInputElement>('#restore-passphrase');
const dialogButton = (text: string) =>
  [...document.body.querySelectorAll<HTMLButtonElement>('[role="alertdialog"] button')].find(
    (button) => button.textContent.trim() === text,
  );
const typeInto = async (input: HTMLInputElement | null, value: string) => {
  if (!input) throw new Error('no field');
  input.value = value;
  input.dispatchEvent(new Event('input'));
  await flushPromises();
};

it('lists the backups, and marks one this server cannot restore', async () => {
  const wrapper = await openPage();
  const rows = wrapper.findAll('[data-backup]');
  expect(rows).toHaveLength(4);
  expect(rows[0]?.text()).toContain('Passwords encrypted');
  expect(rows[1]?.text()).toContain('No passwords');
  const newer = rows[3];
  expect(newer?.text()).toContain('newer than this server');
  expect(newer?.get('button').attributes('disabled')).toBeDefined();
  expect(wrapper.text()).toContain('In /srv/backups/arrhub.');
});

it('backs up now, and says when passwords were left out', async () => {
  const wrapper = await openPage();
  const button = wrapper.findAll('button').find((item) => item.text() === 'Back up now');
  await button?.trigger('click');
  await vi.waitFor(() => {
    expect(wrapper.get('[data-testid="backup-status"]').text()).toBe(
      'Backed up, without passwords and keys, as no passphrase is set.',
    );
  });
  await vi.waitFor(() => {
    expect(wrapper.findAll('[data-backup]')).toHaveLength(5);
  });
});

it('saves the schedule', async () => {
  const wrapper = await openPage();
  const save = () => wrapper.findAll('button').find((item) => item.text() === 'Save');
  expect(save()?.attributes('disabled')).toBeDefined();
  await wrapper.get('#backup-keep').setValue('3');
  await wrapper.get('#backup-interval').setValue('168');
  expect(wrapper.get('[data-testid="schedule-status"]').text()).toBe('Not saved yet');
  await wrapper.get('form').trigger('submit');
  await vi.waitFor(() => {
    expect(wrapper.get('[data-testid="schedule-status"]').text()).toBe('Saved.');
  });
  expect((wrapper.get('#backup-keep').element as HTMLInputElement).value).toBe('3');
});

it('shows why the server refused a folder', async () => {
  server.use(
    http.patch('*/api/backups/settings', () =>
      HttpResponse.json(
        {
          type: 'urn:arrhub:problem:validation-failed',
          title: 'The request is not valid',
          status: 400,
          errors: [
            { path: 'body.folder', message: 'use a full path, such as /srv/backups/arrhub' },
          ],
        },
        { status: 400, headers: { 'Content-Type': 'application/problem+json' } },
      ),
    ),
  );
  const wrapper = await openPage();
  await wrapper.get('#backup-folder').setValue('backups');
  await wrapper.get('form').trigger('submit');
  await vi.waitFor(() => {
    expect(wrapper.text()).toContain('use a full path, such as /srv/backups/arrhub');
  });
});

it('holds a passphrase for the session, empties the field, and forgets it', async () => {
  const wrapper = await openPage();
  const field = wrapper.get('#backup-passphrase');
  expect(field.attributes('type')).toBe('password');
  await field.setValue('correct horse battery');
  await wrapper.findAll('form')[1]?.trigger('submit');
  await vi.waitFor(() => {
    expect(wrapper.get('[data-testid="passphrase-state"]').text()).toContain(
      'encrypt passwords and keys until ArrHub restarts',
    );
  });
  expect((field.element as HTMLInputElement).value).toBe('');

  await wrapper
    .findAll('button')
    .find((item) => item.text() === 'Forget it')
    ?.trigger('click');
  await vi.waitFor(() => {
    expect(wrapper.get('[data-testid="passphrase-state"]').text()).toBe(
      'Scheduled backups leave passwords and keys out.',
    );
  });
});

it('restores with the passphrase, refusing a wrong one, and says to restart', async () => {
  const wrapper = await openPage();
  await wrapper.findAll('[data-backup]')[0]?.get('button').trigger('click');
  await vi.waitFor(() => {
    if (!inDialog('#restore-passphrase')) throw new Error('not yet');
  });
  await typeInto(passphraseField(), 'wrong');
  dialogButton('Restore')?.click();
  await vi.waitFor(() => {
    expect(inDialog('[role="alertdialog"] [role="alert"]')?.textContent).toContain("doesn't match");
  });

  await typeInto(passphraseField(), 'correct horse battery');
  dialogButton('Restore')?.click();
  await vi.waitFor(() => {
    expect(wrapper.get('[data-testid="restore-result"]').text()).toContain(
      'Restart ArrHub to finish the restore',
    );
  });
  expect(wrapper.get('[data-testid="restore-result"]').text()).not.toContain('Left out');
  expect(wrapper.get('[data-testid="restore-pending"]').text()).toContain('Restart ArrHub');
});

it('restores without the passphrase, and lists what it left out', async () => {
  const wrapper = await openPage();
  await wrapper.findAll('[data-backup]')[1]?.get('button').trigger('click');
  await vi.waitFor(() => {
    if (!dialogButton('Restore')) throw new Error('not yet');
  });
  expect(inDialog('#restore-passphrase')).toBeNull();
  dialogButton('Restore')?.click();
  await vi.waitFor(() => {
    expect(wrapper.get('[data-testid="restore-result"]').text()).toContain(
      'Download client password',
    );
  });
});
