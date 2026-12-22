import { type Component, computed, toValue } from 'vue';
import { useRoute } from 'vue-router';
import { navEntries } from '@/app/features';
import { may } from '@/stores/session';

export interface NavItem {
  label: string;
  shortLabel: string;
  icon: Component;
  to: string;
  phone: 'bar' | 'more';
  atFoot: boolean;
  active: boolean;
  badge: number;
}

/**
 * Every navigation entry with its live state. Runs each entry's `useBadge` and `useActive`, so call
 * it once.
 */
export const useNavigation = () => {
  const route = useRoute();
  const entries = navEntries
    .filter(({ access }) => may(access))
    .map((entry) => ({
      entry,
      badge: entry.useBadge?.() ?? 0,
      active: entry.useActive?.() ?? false,
    }));
  return computed(() =>
    entries.map(
      ({
        entry: { label, shortLabel = label, icon, to, phone, atFoot = false },
        badge,
        active,
      }): NavItem => ({
        label,
        icon,
        to,
        phone,
        shortLabel,
        atFoot,
        active: route.path === to || route.path.startsWith(`${to}/`) || toValue(active),
        badge: toValue(badge),
      }),
    ),
  );
};
