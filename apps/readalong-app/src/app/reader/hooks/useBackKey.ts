import { useEffect, useRef } from 'react';
import { useEnv } from '@/context/EnvContext';
import { useDeviceControlStore } from '@/store/deviceStore';
import { eventDispatcher } from '@/utils/event';

/**
 * While `enabled`, the Android Back key calls `onBack` instead of reaching the
 * reader, which closes the book. For full-screen modes that handle their own
 * keyboard; dialogs and popups use useKeyDownActions, and opened on top of the
 * mode they get Back first.
 */
export const useBackKey = (enabled: boolean, onBack: () => void) => {
  const { appService } = useEnv();
  const active = enabled && !!appService?.isAndroidApp;
  const onBackRef = useRef(onBack);
  onBackRef.current = onBack;

  useEffect(() => {
    if (!active) return;
    const { acquireBackKeyInterception, releaseBackKeyInterception } =
      useDeviceControlStore.getState();
    const handleKeyDown = (event: CustomEvent) => {
      if (event.detail.keyName !== 'Back') return false;
      onBackRef.current();
      return true;
    };
    acquireBackKeyInterception();
    eventDispatcher.onSync('native-key-down', handleKeyDown);
    return () => {
      eventDispatcher.offSync('native-key-down', handleKeyDown);
      releaseBackKeyInterception();
    };
  }, [active]);
};
