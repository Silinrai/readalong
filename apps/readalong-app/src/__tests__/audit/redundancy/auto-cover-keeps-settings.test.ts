// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { renderHook } from '@testing-library/react';
import type { SystemSettings } from '@/types/settings';

// The lock-screen cover is written 5 s after a book opens. It used to hold the
// settings object from before its file writes and store that whole object
// afterwards, undoing whatever the reader changed meanwhile.
const h = vi.hoisted(() => ({
  duringWrite: () => {},
  appService: {
    resolveFilePath: async (path: string, base: string) => `/${base}/${path}`,
    exists: async () => false,
    copyFile: async () => {},
    writeFile: async () => h.duringWrite(),
    saveSettings: vi.fn(async (_s: unknown) => {}),
  },
}));

vi.mock('@/context/EnvContext', () => ({
  useEnv: () => ({
    envConfig: { getAppService: async () => h.appService },
    appService: h.appService,
  }),
}));
vi.mock('@/hooks/useTranslation', () => ({ useTranslation: () => (s: string) => s }));
vi.mock('@/store/bookDataStore', () => ({
  useBookDataStore: {
    getState: () => ({ getBookData: () => ({ book: { hash: 'new', format: 'TXT', title: 'T' } }) }),
  },
}));
vi.mock('@/utils/cover', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  renderFallbackCover: async () => new ArrayBuffer(8),
}));

import { useBookCoverAutoSave } from '@/app/reader/hooks/useAutoSaveBookCover';
import { useSettingsStore } from '@/store/settingsStore';

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

test('a setting changed while the cover is being written is kept', async () => {
  useSettingsStore.setState({
    settings: {
      savedBookCoverForLockScreen: 'old',
      globalViewSettings: { defaultFontSize: 16 },
    } as unknown as SystemSettings,
  });
  h.duringWrite = () => {
    // What saveViewSettings does for a global change: a new settings object.
    const { settings, setSettings } = useSettingsStore.getState();
    setSettings({
      ...settings,
      globalViewSettings: { ...settings.globalViewSettings, defaultFontSize: 22 },
    });
  };

  renderHook(() => useBookCoverAutoSave('new-key'));
  await vi.advanceTimersByTimeAsync(5100);

  const { settings } = useSettingsStore.getState();
  expect(settings.savedBookCoverForLockScreen).toBe('new');
  expect(settings.globalViewSettings.defaultFontSize).toBe(22);
  expect(h.appService.saveSettings).toHaveBeenLastCalledWith(settings);
});
