import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { Book } from '@/types/book';
import { DropdownProvider } from '@/context/DropdownContext';
import BookDetailView from '@/components/metadata/BookDetailView';

vi.mock('@/hooks/useTranslation', () => ({ useTranslation: () => (s: string) => s }));
vi.mock('@/context/EnvContext', () => ({ useEnv: () => ({ envConfig: {}, appService: null }) }));
vi.mock('@/store/settingsStore', () => {
  const state = { settings: {} };
  return {
    useSettingsStore: (pick?: (s: typeof state) => unknown) => (pick ? pick(state) : state),
  };
});
vi.mock('@/store/themeStore', () => ({ useThemeStore: () => ({ safeAreaInsets: null }) }));
vi.mock('@/hooks/useKeyDownActions', () => ({ useKeyDownActions: () => {} }));
vi.mock('@/libs/document', () => ({ convertBlobUrlToDataUrl: vi.fn() }));
vi.mock('@/helpers/settings', () => ({ saveSysSettings: vi.fn() }));
vi.mock('@/components/BookCover', () => ({ default: () => null }));

afterEach(cleanup);

// The bulk delete already refuses this (canRemoveFromDeviceOnly, #7318).
it('does not offer Remove from Device Only for a book with no other copy', () => {
  const book = {
    hash: 'h',
    title: 'Only copy',
    author: '',
    format: 'EPUB',
    createdAt: 1,
    updatedAt: 1,
    downloadedAt: 1,
    uploadedAt: null,
  } as Book;
  render(
    <DropdownProvider>
      <BookDetailView
        book={book}
        metadata={{ title: 'Only copy', author: '', language: 'en' } as never}
        fileSize={1}
        onDelete={vi.fn()}
        onDeleteLocalCopy={vi.fn()}
      />
    </DropdownProvider>,
  );
  fireEvent.click(screen.getByLabelText('Delete Book Options'));
  const item = screen.queryByText('Remove from Device Only')?.closest('button');
  expect(!item || item.disabled).toBe(true);
});
