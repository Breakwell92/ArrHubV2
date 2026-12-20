import { FolderTreeIcon } from '@lucide/vue';
import { defineFeature } from '@/app/feature';

export default defineFeature({
  settings: {
    path: 'media-folders',
    label: 'Media folders',
    icon: FolderTreeIcon,
    order: 40,
    component: () => import('./MediaFoldersSettings.vue'),
  },
});
