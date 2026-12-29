import { afterEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { Book } from '@/types/book';
import { useLibraryStore } from '@/store/libraryStore';
import SettingsMenu from '@/app/library/components/SettingsMenu';

const mocks = vi.hoisted(() => ({ appService: {} as Record<string, unknown> }));
vi.mock('@/hooks/useTranslation', () => ({ useTranslation: () => (s: string) => s }));
vi.mock('@/context/EnvContext', () => ({
  useEnv: () => ({ envConfig: {}, appService: mocks.appService }),
}));
vi.mock('@/hooks/useCloudSyncStatus', () => ({ useCloudSyncStatus: () => ({ providers: [] }) }));
vi.mock('@/hooks/useTransferQueue', () => ({ useTransferQueue: () => ({ stats: {} }) }));
vi.mock('@/components/stats/ReadingStatsDialog', () => ({ setReadingStatsDialogVisible: vi.fn() }));
vi.mock('@/components/vocabulary/VocabularyDialog', () => ({
  setVocabularyDialogVisible: vi.fn(),
}));
vi.mock('@/app/library/components/BackupWindow', () => ({ setBackupDialogVisible: vi.fn() }));
vi.mock('@/app/library/components/CacheManagerWindow', () => ({
  setCacheManagerDialogVisible: vi.fn(),
}));
vi.mock('@/app/library/components/MigrateDataWindow', () => ({
  setMigrateDataDirDialogVisible: vi.fn(),
}));
vi.mock('@/components/AboutWindow', () => ({ setAboutDialogVisible: vi.fn() }));
vi.mock('@/components/Menu', () => ({
  default: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));
vi.mock('@/components/MenuItem', () => ({
  default: ({
    label,
    onClick,
    children,
  }: {
    label: string;
    onClick?: () => void;
    children?: React.ReactNode;
  }) => (
    <div>
      <button onClick={onClick}>{label}</button>
      {children}
    </div>
  ),
}));

afterEach(cleanup);

const book = (extra = {}) =>
  ({
    hash: 'a',
    title: 'A',
    author: '',
    format: 'EPUB',
    createdAt: 1,
    updatedAt: 1,
    progress: [10, 100],
    ...extra,
  }) as Book;

it('keeps what changed in the library while metadata was being refreshed', async () => {
  let finish!: (ok: boolean) => void;
  const refreshBookMetadata = vi.fn(() => new Promise<boolean>((resolve) => (finish = resolve)));
  const saveLibraryBooks = vi.fn(async (_books: Book[]) => {});
  // Each load reads the file again, so it is a separate copy of the rows.
  mocks.appService = {
    loadLibraryBooks: async () => [book()],
    refreshBookMetadata,
    saveLibraryBooks,
  };
  useLibraryStore.getState().setLibrary([book()]);
  render(<SettingsMenu onPullLibrary={vi.fn()} />);

  fireEvent.click(screen.getByText('Refresh Metadata'));
  await waitFor(() => expect(refreshBookMetadata).toHaveBeenCalled());
  // The user reads on while the files are being opened one by one.
  act(() => useLibraryStore.getState().updateBookProgress('a', [60, 100], undefined));
  await act(async () => finish(true));
  await waitFor(() => expect(saveLibraryBooks).toHaveBeenCalled());

  expect(useLibraryStore.getState().getBookByHash('a')?.progress).toEqual([60, 100]);
});
