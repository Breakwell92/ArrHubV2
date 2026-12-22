import { DropletIcon } from '@lucide/vue';
import { defineFeature } from '@/app/feature';

export default defineFeature({
  settings: {
    path: 'appearance',
    label: 'Appearance',
    icon: DropletIcon,
    order: 60,
    access: 'member',
    component: () => import('./AppearanceSettings.vue'),
  },
});
