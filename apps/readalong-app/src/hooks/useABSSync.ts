import { useCallback, useEffect } from 'react';
import { useEnv } from '@/context/EnvContext';
import { useABSServerStore } from '@/store/absServerStore';
import { backfillAbsCovers, syncAllAbsServers } from '@/services/audiobookshelf/librarySync';
import type { EnvConfigType } from '@/services/environment';
import type { AppService } from '@/types/system';

const AUTO_CHECK_INTERVAL_MS = 5 * 60 * 1000;

let running: Promise<string[]> | null = null;

// Retry hydration while the store is empty instead of caching the first
// attempt: `EnvProvider` publishes `appService` BEFORE
// `appService.loadSettings()` resolves, so a mount-time hydration can read the
// `{}` placeholder settings and come back with nothing. An empty store is no
// information, not "the user has no servers" — caching it stranded ABS sync
// (and left every later `saveABSServers` writing an empty list) for the whole
// session. `loadABSServers` is a cheap in-memory read, so re-running it is fine.
const syncServers = async (appService: AppService, envConfig: EnvConfigType) => {
  const store = useABSServerStore.getState();
  if (store.servers.length === 0) await store.loadABSServers(envConfig);
  if (useABSServerStore.getState().getAvailableServers().length === 0) return [];
  // Covers first, unauthenticated: books adopted via the cloud channel
  // must not stay coverless behind a failing (or absent) login.
  await backfillAbsCovers(appService);
  return syncAllAbsServers(appService);
};

/**
 * Sync the Audiobookshelf servers, joining a run already under way. Resolves
 * to the names of the servers that failed. Callable from any screen: Settings
 * uses it inside a book, where {@link useABSSync} isn't mounted.
 */
export const runABSSync = (appService: AppService, envConfig: EnvConfigType): Promise<string[]> => {
  running ??= syncServers(appService, envConfig).finally(() => {
    running = null;
  });
  return running;
};

export function useABSSync() {
  const { appService, envConfig } = useEnv();

  /** Resolves false when a server could not be synced. */
  const checkABSServers = useCallback(async () => {
    if (!appService) return true;
    try {
      return (await runABSSync(appService, envConfig)).length === 0;
    } catch (error) {
      console.error('ABS sync error:', error);
      return false;
    }
  }, [appService, envConfig]);

  // Auto-trigger on startup once the app service is ready.
  useEffect(() => {
    checkABSServers();
  }, [checkABSServers]);

  // Periodic background sync.
  useEffect(() => {
    if (!appService) return;
    const intervalId = setInterval(() => {
      checkABSServers();
    }, AUTO_CHECK_INTERVAL_MS);
    return () => clearInterval(intervalId);
  }, [appService, checkABSServers]);

  return { checkABSServers };
}
