import { GlobeIcon } from '@lucide/vue';
import { defineFeature } from '@/app/feature';

export default defineFeature({
  settings: {
    path: 'remote-access',
    label: 'Remote access',
    icon: GlobeIcon,
    order: 65,
    component: () => import('./RemoteAccessSettings.vue'),
  },
});
