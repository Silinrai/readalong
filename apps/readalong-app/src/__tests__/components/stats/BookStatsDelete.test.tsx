import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { BookStats } from '@/types/statistics';
import { eventDispatcher } from '@/utils/event';

// Deleting a book's reading statistics (#7494) from Reading Statistics →
// Statistics by Book, and from the Reading Statistics section of Book Details.

const env = vi.hoisted(() => ({ appService: {}, envConfig: {} }));
const db = vi.hoisted(() => ({ open: vi.fn() }));
const sync = vi.hoisted(() => ({
  user: null as object | null,
  pullStats: vi.fn(),
  deleteBookStats: vi.fn(),
}));
vi.mock('@/context/EnvContext', () => ({ useEnv: () => env }));
vi.mock('@/hooks/useTranslation', () => ({
  useTranslation: () => (s: string, p?: Record<string, unknown>) =>
    p ? s.replace(/\{\{(\w+)\}\}/g, (_m, k: string) => String(p[k] ?? '')) : s,
}));
vi.mock('@/services/statistics/statisticsDb', () => ({ StatisticsDb: db }));
vi.mock('@/context/AuthContext', () => ({ useAuth: () => ({ user: sync.user }) }));
vi.mock('@/services/sync/syncCategories', () => ({ isSyncCategoryEnabled: () => true }));
vi.mock('@/services/statistics/statsSync', () => ({
  pullStats: sync.pullStats,
  deleteBookStats: sync.deleteBookStats,
}));
vi.mock('@/libs/sync', () => ({ SyncClient: class SyncClient {} }));
vi.mock('@/helpers/settings', () => ({ saveSysSettings: vi.fn() }));

const entry = (md5: string, title: string, seconds: number): BookStats => ({
  md5,
  title,
  authors: 'Author',
  seconds,
  pages: 12,
  lastRead: 1_780_000_000,
});

// A fake StatisticsDb whose books disappear once deleteBookStats ran for them.
const fakeDb = (books: BookStats[]) => {
  let left = books;
  sync.deleteBookStats.mockImplementation(async (_db, _client, book: { bookMd5: string }) => {
    left = left.filter((b) => b.md5 !== book.bookMd5);
  });
  const fake = {
    getQuarterHourDurations: async () => [],
    getBookQuarterHourDurations: async () => [],
    getReadingTotals: vi.fn(async () => ({
      seconds: left.reduce((s, b) => s + b.seconds, 0),
      books: left.length,
      pages: 0,
    })),
    getBookStats: vi.fn(async (md5?: string) => left.filter((b) => !md5 || b.md5 === md5)),
  };
  db.open.mockResolvedValue(fake);
  return fake;
};

beforeEach(() => {
  sync.user = null;
  sync.pullStats.mockReset().mockResolvedValue(undefined);
  sync.deleteBookStats.mockReset();
});
afterEach(() => cleanup());

const openBooksPage = async () => {
  const { default: ReadingStatsDialog, setReadingStatsDialogVisible } = await import(
    '@/components/stats/ReadingStatsDialog'
  );
  render(<ReadingStatsDialog />);
  await act(async () => setReadingStatsDialogVisible(true));
  fireEvent.click(await screen.findByRole('button', { name: 'Statistics by Book' }));
};

describe('Statistics by Book', () => {
  it('keeps the book and says so when the deletion fails', async () => {
    fakeDb([entry('a', 'Dune', 600)]);
    sync.deleteBookStats.mockRejectedValue(new Error('offline'));
    const toast = vi.spyOn(eventDispatcher, 'dispatch');
    vi.spyOn(console, 'error').mockImplementation(() => {});
    await openBooksPage();
    fireEvent.click(await screen.findByRole('button', { name: 'Delete statistics of Dune' }));
    fireEvent.click(
      within(await screen.findByRole('alert')).getByRole('button', { name: 'Delete' }),
    );
    await waitFor(() =>
      expect(toast).toHaveBeenCalledWith('toast', {
        type: 'error',
        message: 'Failed to delete reading statistics',
      }),
    );
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getByText('Dune')).toBeTruthy();
  });

  it('says the list failed to load rather than that there are no statistics', async () => {
    const fake = fakeDb([entry('a', 'Dune', 600)]);
    fake.getBookStats.mockRejectedValue(new Error('locked'));
    vi.spyOn(console, 'error').mockImplementation(() => {});
    await openBooksPage();
    expect(await screen.findByText('Failed to load reading statistics')).toBeTruthy();
    expect(screen.queryByText('No reading statistics yet')).toBeNull();
  });
});

describe('Book Details: Reading Statistics', () => {
  const renderSection = async (books: BookStats[]) => {
    fakeDb(books);
    const { default: BookStatsSection } = await import('@/components/stats/BookStatsSection');
    render(<BookStatsSection book={{ hash: 'a', title: 'Dune', author: 'Author' }} />);
  };

  it('offers nothing to delete for a book with no statistics', async () => {
    await renderSection([entry('b', 'Other', 60)]);
    expect(await screen.findByText('No reading statistics yet')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Delete Statistics' })).toBeNull();
  });
});
