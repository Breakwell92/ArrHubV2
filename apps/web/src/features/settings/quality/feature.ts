import { GaugeIcon } from '@lucide/vue';
import { defineFeature } from '@/app/feature';

export default defineFeature({
  settings: {
    path: 'quality',
    label: 'Quality and size',
    icon: GaugeIcon,
    order: 30,
    component: () => import('./QualitySettings.vue'),
  },
});
