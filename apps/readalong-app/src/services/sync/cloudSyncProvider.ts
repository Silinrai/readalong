import type { SystemSettings } from '@/types/settings';
import type { FileSyncBackendKind } from '@/services/sync/file/providerRegistry';

/**
 * Readalong syncs the library (book files, progress and notes) through one
 * backend: the user's Google Drive, when they have connected it.
 */
export type CloudSyncProviderKind = FileSyncBackendKind;

/** Settings slice key for a backend kind. */
export const settingsKeyForBackend = (_kind: FileSyncBackendKind): 'googleDrive' => 'googleDrive';

/** Human-readable provider name (a product name, deliberately untranslated). */
export const cloudProviderDisplayName = (_kind: CloudSyncProviderKind): string => 'Google Drive';

/** The backends switched on for this device. */
export const getActiveFileSyncBackends = (
  settings: SystemSettings | null | undefined,
): FileSyncBackendKind[] => (settings?.googleDrive?.enabled ? ['gdrive'] : []);

/**
 * Upgrade helper: a Drive connection made before "sync book files" existed
 * would back up nothing, so turn book syncing on for it. Mutates `settings`
 * and returns whether anything changed.
 */
export const applySyncBooksAutoEnable = (settings: SystemSettings): boolean => {
  if (settings.googleDrive?.enabled && !settings.googleDrive.syncBooks) {
    settings.googleDrive = { ...settings.googleDrive, syncBooks: true };
    return true;
  }
  return false;
};
