import type { MemberRole } from '@arrhub/contracts';

/** How each role is named and explained, in the order they are offered. */
export const roles: Record<MemberRole, { label: string; explanation: string }> = {
  member: {
    label: 'Member',
    explanation: 'Browses, watches, and asks for titles. Changes nothing in the library.',
  },
  admin: {
    label: 'Admin',
    explanation:
      'Does everything, including deleting files and changing settings, at home or on Tailscale.',
  },
};
export const roleNames: MemberRole[] = ['member', 'admin'];
