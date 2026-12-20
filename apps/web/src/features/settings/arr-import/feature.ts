import { ImportIcon } from '@lucide/vue';
import { defineFeature } from '@/app/feature';

export default defineFeature({
  settings: {
    path: 'import',
    label: 'Import from *arr',
    icon: ImportIcon,
    order: 50,
    component: () => import('./ArrImportSettings.vue'),
  },
});
