import { FolderSearchIcon } from '@lucide/vue';
import { defineFeature } from '@/app/feature';

export default defineFeature({
  settings: {
    path: 'library-folders',
    label: 'Library folders',
    icon: FolderSearchIcon,
    order: 55,
    component: () => import('./LibraryFoldersSettings.vue'),
  },
});
