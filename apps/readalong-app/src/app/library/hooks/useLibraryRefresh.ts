import type { RefObject } from 'react';
import { useEnv } from '@/context/EnvContext';
import { useABSSync } from '@/hooks/useABSSync';
import { usePullToRefresh } from '@/hooks/usePullToRefresh';
import { useTranslation } from '@/hooks/useTranslation';
import { useLibraryStore } from '@/store/libraryStore';
import { eventDispatcher } from '@/utils/event';

// Readalong: pulling down looks for new and updated books and audiobooks.
// It never asks to sign in (that's in Settings): it reloads the library from
// this device, asks the PC queue for audiobooks that are ready, and runs the
// syncs that are already connected. Each part runs on its own, so one that
// fails (the PC is off, a server is unreachable) doesn't stop the others.
export function useLibraryRefresh(
  scrollRef: RefObject<HTMLDivElement | null>,
  syncWithDrive: () => Promise<boolean>,
) {
  const _ = useTranslation();
  const { envConfig } = useEnv();
  const { checkABSServers } = useABSSync();

  const refresh = async () => {
    const steps: Array<() => Promise<unknown>> = [
      // Books on this device, as saved (a reader window or an import may
      // have changed them since the library was drawn).
      async () => {
        const appService = await envConfig.getAppService();
        useLibraryStore.getState().setLibrary(await appService.loadLibraryBooks());
      },
      // Audiobooks the PC has ready (useAudiobookAutoImport does the work).
      () => eventDispatcher.dispatch('readalong-queue-import-now', {}),
      // Connected syncs only (Google Drive, Audiobookshelf): each is a no-op
      // when it isn't set up, and neither asks to sign in.
      async () => {
        if (!(await syncWithDrive())) throw new Error('Google Drive sync failed');
      },
      async () => {
        if (!(await checkABSServers())) throw new Error('Audiobookshelf sync failed');
      },
    ];
    const results = await Promise.allSettled(steps.map((step) => step()));
    const failed = results.filter((r) => r.status === 'rejected');
    failed.forEach((r) =>
      console.warn('[readalong] refresh step failed', (r as PromiseRejectedResult).reason),
    );
    if (failed.length) {
      eventDispatcher.dispatch('toast', {
        type: 'warning',
        timeout: 4000,
        message: _('Refreshed, but some sources could not be reached'),
      });
    }
  };

  usePullToRefresh(scrollRef, refresh, refresh);
}
