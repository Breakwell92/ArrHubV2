import { DatabaseBackupIcon } from '@lucide/vue';
import { defineFeature } from '@/app/feature';

export default defineFeature({
  settings: {
    path: 'backup',
    label: 'Backup and restore',
    icon: DatabaseBackupIcon,
    order: 67,
    component: () => import('./BackupSettings.vue'),
  },
});
