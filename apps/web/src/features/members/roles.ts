import type { MemberRole } from '@arrhub/contracts';

/** How each role is named and explained, in the order they are offered. */
export const roles: Record<MemberRole, { label: string; explanation: string }> = {
  member: {
    label: 'Member',
    explanation: 'Watches, adds, searches for, downloads and deletes titles. No settings.',
  },
  admin: {
    label: 'Admin',
    explanation:
      'Does everything, including deleting files and changing settings, from any address.',
  },
};
export const roleNames: MemberRole[] = ['member', 'admin'];
