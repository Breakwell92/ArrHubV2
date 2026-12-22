import { afterEach, expect, it, vi } from 'vitest';
import { api } from '@/api';
import { clearSession } from '@/stores/session';
import { useTestApp } from '../../../mock/test-app';

const { open } = useTestApp();
afterEach(() => {
  clearSession();
});

const button = (label: string) =>
  vi.waitFor(() => {
    const found = document.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`);
    if (!found) throw new Error(`No button ${label}`);
    return found;
  });
const asAlex = async () => {
  clearSession();
  await api.session.acceptInvite({
    body: { secret: 'mock-invite', password: 'long enough', device: { name: 'Phone' } },
  });
};

it('lets an admin approve what a member asked for, which adds it', async () => {
  clearSession();
  await open('/requests');
  const [request] = (await api.requests.list()).items;
  if (!request) throw new Error('the mock has no request');
  (await button(`Approve ${request.title}`)).click();
  await vi.waitFor(async () => {
    const [answered] = (await api.requests.list()).items;
    expect(answered).toMatchObject({ status: 'approved' });
    expect(answered?.titleId).toBeDefined();
  });
  await vi.waitFor(() => {
    expect(document.querySelector('[data-request]')?.textContent).toContain('Approved');
  });
});

it('shows a member only their own', async () => {
  await asAlex();
  await open('/requests');
  await vi.waitFor(() => {
    expect(document.body.textContent).toContain('No requests');
  });
});
