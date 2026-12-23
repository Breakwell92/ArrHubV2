import { isAdmin } from '@/stores/session';
import { useUpdateStore } from './update-store';

/** 1 while there is an update to install. Only admins may ask, so for anyone else it stays 0. */
export const useUpdateBadge = () => {
  if (!isAdmin.value) return 0;
  const store = useUpdateStore();
  store.keepFresh();
  return () => (store.data?.available ? 1 : 0);
};
