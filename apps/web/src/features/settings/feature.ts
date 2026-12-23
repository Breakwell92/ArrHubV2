import { SettingsIcon } from '@lucide/vue';
import { defineFeature } from '@/app/feature';
import { useUpdateBadge } from './updates/badge';

// The router adds /settings itself, as its sections come from every feature.
export default defineFeature({
  nav: {
    label: 'Settings',
    icon: SettingsIcon,
    to: '/settings',
    access: 'member',
    order: 80,
    phone: 'more',
    atFoot: true,
    useBadge: useUpdateBadge,
  },
});
