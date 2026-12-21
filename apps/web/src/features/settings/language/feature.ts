import { LanguagesIcon } from '@lucide/vue';
import { defineFeature } from '@/app/feature';

export default defineFeature({
  settings: {
    path: 'language',
    label: 'Language',
    icon: LanguagesIcon,
    order: 35,
    component: () => import('./LanguageSettings.vue'),
  },
});
