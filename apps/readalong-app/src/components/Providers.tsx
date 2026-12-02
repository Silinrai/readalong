'use client';

import { installUpstreamBlock } from '@/readalong/upstream';
import '@/utils/polyfill';
import { migrateReadalongSettings } from '@/readalong/migrations';
import i18n from '@/i18n/i18n';
import { useEffect } from 'react';
import { IconContext } from 'react-icons';
import { useEnv } from '@/context/EnvContext';
import WindowResizeHandles from '@/components/WindowResizeHandles';
import WindowOutline from '@/components/WindowOutline';
import { initSystemThemeListener, loadDataTheme } from '@/store/themeStore';
import { useSettingsStore } from '@/store/settingsStore';
import { useCustomTextureStore } from '@/store/customTextureStore';
import { useSafeAreaInsets } from '@/hooks/useSafeAreaInsets';
import { useDefaultIconSize } from '@/hooks/useResponsiveSize';
import { useBackgroundTexture } from '@/hooks/useBackgroundTexture';
import { getLocale } from '@/utils/misc';
import { getDirFromUILanguage } from '@/utils/rtl';
import { getAndroidPatchedViewportContent } from '@/utils/viewport';
import { applyReduceMotion } from '@/utils/motion';
import { getLibraryViewSettings } from '@/helpers/settings';
import { DropdownProvider } from '@/context/DropdownContext';
import { CommandPaletteProvider, CommandPalette } from '@/components/command-palette';
import AtmosphereOverlay from '@/components/AtmosphereOverlay';
import AppLockScreen from '@/components/AppLockScreen';
import CarMediaLibraryBridge from '@/components/CarMediaLibraryBridge';
import AppLockDialog from '@/components/settings/AppLockDialog';
import { useAppLockStore } from '@/store/appLockStore';

// Readalong: no requests to the upstream project's servers, from anywhere in
// the app (readalong/upstream.ts). Installed when this module loads, before
// any component can fetch.
installUpstreamBlock();

const Providers = ({ children }: { children: React.ReactNode }) => {
  const { envConfig, appService } = useEnv();
  const { applyUILanguage } = useSettingsStore();
  const { applyBackgroundTexture } = useBackgroundTexture();
  const {
    isInitialized: isLockInitialized,
    isUnlocked,
    initialize: initializeAppLock,
  } = useAppLockStore();
  const iconSize = useDefaultIconSize();
  useSafeAreaInsets(); // Initialize safe area insets

  useEffect(() => {
    const handlerLanguageChanged = (lng: string) => {
      document.documentElement.lang = lng;
      // Set RTL class on document for targeted styling without affecting layout
      const dir = getDirFromUILanguage();
      if (dir === 'rtl') {
        document.documentElement.classList.add('ui-rtl');
      } else {
        document.documentElement.classList.remove('ui-rtl');
      }
    };

    const locale = getLocale();
    handlerLanguageChanged(locale);
    i18n.on('languageChanged', handlerLanguageChanged);
    return () => {
      i18n.off('languageChanged', handlerLanguageChanged);
    };
  }, []);

  useEffect(() => {
    loadDataTheme();
    if (appService) {
      initSystemThemeListener(appService);
      // Windows: the main window is created hidden and only mapped once the
      // themed page is painted (the shell listens for this event) — see
      // lib.rs. Other platforms ignore it.
      import('@tauri-apps/api/event')
        .then(({ emit }) => {
          // Emit only after the themed frame has actually been painted
          // (two rAFs = one full render). Hidden windows never fire rAF,
          // so race a short fallback timer — beyond it, the page is
          // painted anyway and emitting immediately is the pre-existing
          // verified behavior.
          const painted = new Promise<void>((resolve) => {
            requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
          });
          Promise.race([painted, new Promise<void>((r) => setTimeout(r, 100))]).then(() =>
            emit('window-themed').catch(() => {}),
          );
        })
        .catch(() => {});
      appService.loadSettings().then((loadedSettings) => {
        // Readalong: one-time settings migrations.
        const migrated = migrateReadalongSettings(loadedSettings);
        const settings = migrated ?? loadedSettings;
        if (migrated) void appService.saveSettings(migrated);
        const globalViewSettings = settings.globalViewSettings;
        applyUILanguage(globalViewSettings.uiLanguage);
        applyReduceMotion(!!settings.reduceMotion);
        // Seed the customTextureStore with the disk-loaded textures (preserving
        // their saved ids) so the boot-time applyBackgroundTexture below can
        // resolve a custom textureId. Without this, the store is empty until
        // ThemePanel runs — and the in-hook addTexture fallback re-derives the
        // id from name, which mismatches whenever the saved id wasn't computed
        // from the current name (legacy imports, name-based id collisions).
        if (settings.customTextures?.length) {
          useCustomTextureStore.getState().setTextures(settings.customTextures);
        }
        // The app boots onto the library, so apply the library background
        // (which inherits the reader/global texture until decoupled). The
        // reader re-applies its own texture when a book opens (issue #4743).
        applyBackgroundTexture(envConfig, getLibraryViewSettings(settings));
        // Initialize the app-lock gate from on-disk settings. Until
        // this runs, the gate renders nothing — guarantees the
        // library can't flash on screen before the lock screen does.
        initializeAppLock({
          enabled: !!settings.pinCodeEnabled,
          hash: settings.pinCodeHash,
          salt: settings.pinCodeSalt,
          biometricUnlockEnabled: !!settings.biometricUnlockEnabled,
        });
      });
    }
  }, [envConfig, appService, applyUILanguage, applyBackgroundTexture, initializeAppLock]);

  useEffect(() => {
    const meta = document.querySelector<HTMLMetaElement>('meta[name="viewport"]');
    if (!meta) return;
    const updated = getAndroidPatchedViewportContent(navigator.userAgent, meta.content);
    if (updated) meta.content = updated;
  }, []);

  // Make sure appService is available in all children components
  if (!appService) return;

  // App-lock gate. While the lock store is uninitialized we render
  // nothing — without this guard the library would flash on screen
  // for a few hundred ms before `loadSettings` resolved and let the
  // lock store decide whether to lock.
  const showAppLockScreen = isLockInitialized && !isUnlocked;
  const appShellHidden = !isLockInitialized || !isUnlocked;

  return (
    <>
      <CarMediaLibraryBridge />
      <IconContext.Provider value={{ size: `${iconSize}px` }}>
        <DropdownProvider>
          <CommandPaletteProvider>
            <div
              aria-hidden={appShellHidden}
              style={appShellHidden ? { display: 'none' } : undefined}
            >
              {children}
              <CommandPalette />
              <AtmosphereOverlay />
              <WindowResizeHandles />
            </div>
            <AppLockDialog />
            {showAppLockScreen && <AppLockScreen />}
            <WindowOutline />
          </CommandPaletteProvider>
        </DropdownProvider>
      </IconContext.Provider>
    </>
  );
};

export default Providers;
