import { type Component, computed, toValue } from 'vue';
import { useRoute } from 'vue-router';
import { navEntries } from '@/app/features';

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

/** Every navigation entry with its live state. Runs each entry's `useBadge`, so call it once. */
export const useNavigation = () => {
  const route = useRoute();
  const entries = navEntries.map((entry) => ({ entry, badge: entry.useBadge?.() ?? 0 }));
  return computed(() =>
    entries.map(
      ({
        entry: { label, shortLabel = label, icon, to, phone, atFoot = false },
        badge,
      }): NavItem => ({
        label,
        icon,
        to,
        phone,
        shortLabel,
        atFoot,
        active: route.path === to || route.path.startsWith(`${to}/`),
        badge: toValue(badge),
      }),
    ),
  );
};
