import type { Device, InviteLifetime, Member } from '@arrhub/contracts';
import { defineStore } from 'pinia';
import { api } from '@/api';
import { useResource } from '@/stores/_base/resource';
import type { BodyOf } from '../settings/_shared/body';

export type MemberDraft = BodyOf<typeof api.members.create>;

/** The people who may sign in, and the devices they are signed in on. */
export const useMembersStore = defineStore('members', () => {
  const resource = useResource<{ members: Member[]; devices: Device[] }>(async (signal) => {
    const [members, devices] = await Promise.all([
      api.members.list({ signal }),
      api.devices.list({ query: { pageSize: 100 }, signal }),
    ]);
    return { members: members.items, devices: devices.items.filter(({ revoked }) => !revoked) };
  });

  const create = async (body: MemberDraft): Promise<Member> => {
    const made = await api.members.create({ body });
    await resource.refresh();
    return made;
  };
  const update = async (memberId: Member['id'], body: MemberDraft) => {
    await api.members.update({ params: { memberId }, body });
    await resource.refresh();
  };
  const remove = async (memberId: Member['id']) => {
    await api.members.remove({ params: { memberId } });
    await resource.refresh();
  };
  const invite = (memberId: Member['id'], lifetime: InviteLifetime) =>
    api.members.invite({ params: { memberId }, body: { lifetime } });
  const signOutDevice = async (deviceId: Device['id']) => {
    await api.devices.revoke({ params: { deviceId } });
    await resource.refresh();
  };

  return { ...resource, create, update, remove, invite, signOutDevice };
});
