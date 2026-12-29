// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { SystemSettings } from '@/types/settings';

const RESTORED = { version: 1, openLastBooks: true, lastOpenBooks: [] };
const mocks = vi.hoisted(() => ({ disk: {} as Record<string, unknown> }));

vi.mock('@/hooks/useScreenWakeLock', () => ({ useScreenWakeLock: vi.fn() }));
vi.mock('@/services/backupService', () => ({
  saveBackupFile: vi.fn(),
  restoreFromBackupZip: vi.fn(async () => {
    mocks.disk = { ...RESTORED };
    return { booksAdded: 0, booksUpdated: 0, libraryRestored: true, settingsRestored: true };
  }),
}));
vi.mock('@/hooks/useFileSelector', () => ({
  useFileSelector: () => ({ selectFiles: async () => ({ files: [{ path: '/b.zip' }] }) }),
}));
vi.mock('@/hooks/useTranslation', () => ({ useTranslation: () => (key: string) => key }));
vi.mock('@/context/EnvContext', () => {
  const appService = {
    isMobile: true,
    openFile: async () => new File([], 'b.zip'),
    loadLibraryBooks: async () => [],
    loadSettings: async () => ({ ...mocks.disk }),
    saveSettings: async (s: Record<string, unknown>) => {
      mocks.disk = { ...s };
    },
  };
  const envConfig = { getAppService: async () => appService };
  return { useEnv: () => ({ appService, envConfig }) };
});
vi.mock('@/components/Dialog', () => ({
  default: ({ id, children }: { id?: string; children: React.ReactNode }) => (
    <div id={id}>{children}</div>
  ),
}));

import { BackupWindow, setBackupDialogVisible } from '@/app/library/components/BackupWindow';
import { useSettingsStore } from '@/store/settingsStore';

afterEach(cleanup);

it('restored settings reach the running app, so its next save keeps them', async () => {
  useSettingsStore.setState({
    settings: { version: 1, openLastBooks: false } as unknown as SystemSettings,
  });
  render(<BackupWindow onPullLibrary={vi.fn()} />);
  await act(async () => setBackupDialogVisible(true));
  await act(async () => {
    fireEvent.click(screen.getByText('Restore from Backup'));
    await new Promise((r) => setTimeout(r, 20));
  });
  expect(mocks.disk['openLastBooks']).toBe(true);
  expect(useSettingsStore.getState().settings.openLastBooks).toBe(true);
});
