import type { SystemSettings } from '@/types/settings';
import type { EnvConfigType } from '@/services/environment';
import type { CloudSyncProviderKind } from '@/services/sync/cloudSyncProvider';
import { settingsKeyForBackend } from '@/services/sync/cloudSyncProvider';
import { useSettingsStore } from '@/store/settingsStore';

/**
 * Turn a sync provider on or off. The first activation on this device also
 * turns on syncing book files ("mirror my library here"); a reconnect keeps
 * the user's toggles. Turning it off keeps the account label so turning it
 * back on needs no re-entry.
 */
export const withCloudProviderEnabled = (
  settings: SystemSettings,
  kind: CloudSyncProviderKind,
  enabled: boolean,
): SystemSettings => {
  const key = settingsKeyForBackend(kind);
  const slice = settings[key];
  const activating = enabled && !slice?.enabled;
  const firstActivation = activating && !slice?.deviceId;
  return {
    ...settings,
    [key]: { ...slice, enabled, ...(firstActivation ? { syncBooks: true } : {}) },
  };
};

/**
 * Switch a provider on or off and save. `mutate` runs first so a connect flow
 * can set the account label. Hydrates the settings store too, which the OAuth
 * callback page never loaded.
 */
export const persistCloudProviderEnabled = async (
  envConfig: EnvConfigType,
  kind: CloudSyncProviderKind,
  enabled: boolean,
  mutate: (settings: SystemSettings) => SystemSettings = (s) => s,
): Promise<SystemSettings> => {
  const store = useSettingsStore.getState();
  const appService = await envConfig.getAppService();
  const current = store.settings?.version ? store.settings : await appService.loadSettings();
  const next = withCloudProviderEnabled(mutate(current), kind, enabled);
  store.setSettings(next);
  await appService.saveSettings(next);
  return next;
};
