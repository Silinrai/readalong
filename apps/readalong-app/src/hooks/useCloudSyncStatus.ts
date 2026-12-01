import { useMemo } from 'react';
import { useSettingsStore } from '@/store/settingsStore';
import { useFileSyncStore } from '@/store/fileSyncStore';
import { useTranslation } from '@/hooks/useTranslation';
import { formatSyncTimeFromNow } from '@/utils/time';
import {
  cloudProviderDisplayName,
  settingsKeyForBackend,
  type CloudSyncProviderKind,
} from '@/services/sync/cloudSyncProvider';
import { getReadyFileSyncBackends } from '@/services/sync/file/runLibrarySync';

/** One connected provider's health. */
export interface CloudSyncProviderStatus {
  kind: CloudSyncProviderKind;
  /** Product name — deliberately untranslated. */
  name: string;
  /** Newest successful sync, or 0 when it never synced. */
  lastSyncedAt: number;
  syncing: boolean;
  failed: boolean;
}

export interface CloudSyncStatus {
  /** Providers that can actually sync right now. */
  providers: CloudSyncProviderStatus[];
  /** True while a provider is mid-run. */
  syncing: boolean;
  /** True when a provider's last run ended in an error. */
  failed: boolean;
  /** Newest successful sync across providers, or 0. */
  lastSyncedAt: number;
  /** Ready-to-render status line for a menu row. */
  label: string;
}

/** Sync status for the menus: Google Drive, when it is connected. */
export const useCloudSyncStatus = (): CloudSyncStatus => {
  const _ = useTranslation();
  const settings = useSettingsStore((state) => state.settings);
  const fileSyncByKind = useFileSyncStore((state) => state.byKind);
  const fileSyncLastError = useFileSyncStore((state) => state.lastErrorByKind);

  return useMemo(() => {
    // A web Google Drive whose token expired is still `enabled` but skipped,
    // so it would lend a stale lastSyncedAt to "Synced X ago".
    const providers: CloudSyncProviderStatus[] = getReadyFileSyncBackends(settings).map((kind) => ({
      kind,
      name: cloudProviderDisplayName(kind),
      lastSyncedAt: settings[settingsKeyForBackend(kind)]?.lastSyncedAt ?? 0,
      syncing: !!fileSyncByKind[kind]?.isSyncing,
      failed: !!fileSyncLastError[kind],
    }));
    const syncing = providers.some((p) => p.syncing);
    const failed = providers.some((p) => p.failed);
    const lastSyncedAt = Math.max(0, ...providers.map((p) => p.lastSyncedAt));
    const label = syncing
      ? _('Syncing…')
      : failed
        ? _('Sync failed')
        : lastSyncedAt
          ? _('Synced {{time}}', { time: formatSyncTimeFromNow(lastSyncedAt) })
          : _('Never synced');
    return { providers, syncing, failed, lastSyncedAt, label };
  }, [_, settings, fileSyncByKind, fileSyncLastError]);
};

export default useCloudSyncStatus;
