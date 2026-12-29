import { useEffect, useRef, useState } from 'react';
import { useEnv } from '@/context/EnvContext';
import { useSettingsStore } from '@/store/settingsStore';
import { useSidebarStore } from '@/store/sidebarStore';
import { saveSysSettings } from '@/helpers/settings';

const isNarrowScreen = () => window.innerWidth < 640;

const useSidebar = (initialWidth: string, isPinned: boolean) => {
  const { envConfig } = useEnv();
  const { settings } = useSettingsStore();
  const {
    sideBarWidth,
    isSideBarVisible,
    isSideBarPinned,
    getSideBarWidth,
    setSideBarWidth,
    setSideBarVisible,
    setSideBarPin,
    toggleSideBar,
    toggleSideBarPin,
  } = useSidebarStore();

  useEffect(() => {
    setSideBarWidth(initialWidth);
    const pinned = isPinned && !isNarrowScreen();
    setSideBarPin(pinned);
    setSideBarVisible(pinned);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Folding to a narrow screen makes a pinned sidebar a full-width sheet with no
  // pin button: treat it as one, and pin it again after unfolding.
  const [isNarrow, setIsNarrow] = useState(isNarrowScreen);
  const visibleBeforeFoldRef = useRef(true);
  useEffect(() => {
    const handleResize = () => setIsNarrow(isNarrowScreen());
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);
  useEffect(() => {
    const { isSideBarPinned, isSideBarVisible } = useSidebarStore.getState();
    if (isNarrow && isSideBarPinned) {
      visibleBeforeFoldRef.current = isSideBarVisible;
      setSideBarPin(false);
      setSideBarVisible(false);
    } else if (!isNarrow && isPinned && !isSideBarPinned) {
      setSideBarPin(true);
      if (visibleBeforeFoldRef.current) setSideBarVisible(true);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isNarrow]);

  const handleSideBarResize = (newWidth: string) => {
    setSideBarWidth(newWidth);
    settings.globalReadSettings.sideBarWidth = newWidth;
  };

  const handleSideBarTogglePin = () => {
    toggleSideBarPin();
    if (isSideBarPinned && isSideBarVisible) setSideBarVisible(false);
    const globalReadSettings = settings.globalReadSettings;
    const newGlobalReadSettings = { ...globalReadSettings, isSideBarPinned: !isSideBarPinned };
    saveSysSettings(envConfig, 'globalReadSettings', newGlobalReadSettings);
  };

  return {
    sideBarWidth,
    isSideBarPinned,
    isSideBarVisible,
    getSideBarWidth,
    handleSideBarResize,
    handleSideBarTogglePin,
    setSideBarVisible,
    toggleSideBar,
  };
};

export default useSidebar;
