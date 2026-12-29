// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import ImportFromFolderDialog from '@/app/library/components/ImportFromFolderDialog';
import type { WatchedFolder } from '@/app/library/components/WatchedFoldersPane';

vi.mock('@/hooks/useTranslation', () => ({
  useTranslation: () => (key: string, options?: Record<string, string | number>) => {
    if (!options) return key;
    return key.replace(/{{(\w+)}}/g, (_match, name) => String(options[name] ?? ''));
  },
}));

vi.mock('@/hooks/useKeyDownActions', () => ({
  useKeyDownActions: () => ({ current: null }),
}));

vi.mock('@/components/Dialog', () => ({
  __esModule: true,
  default: ({
    isOpen,
    title,
    children,
  }: {
    isOpen: boolean;
    title?: string;
    children: React.ReactNode;
  }) =>
    isOpen ? (
      <div role='dialog' aria-label={title}>
        {children}
      </div>
    ) : null,
}));

const WATCHED: WatchedFolder[] = [
  { path: '/Users/me/Books', flatten: false },
  { path: '/Users/me/Comics', flatten: true },
];

const setup = (overrides: Partial<React.ComponentProps<typeof ImportFromFolderDialog>> = {}) => {
  const props = {
    initialDirectory: '/Users/me/Books',
    initialReadInPlace: true,
    initialAutoImport: true,
    watchedFolders: WATCHED,
    onPickDirectory: vi.fn(),
    onCancel: vi.fn(),
    onConfirm: vi.fn(),
    onUnwatchFolder: vi.fn(),
    onSetWatchedFolderFlatten: vi.fn(),
    ...overrides,
  };
  const utils = render(<ImportFromFolderDialog {...props} />);
  return { ...utils, props };
};

afterEach(cleanup);

it('keeps watching a watched folder picked after opening on another one', async () => {
  const { props } = setup({
    initialDirectory: '/Users/me/Downloads',
    initialAutoImport: false,
    isRegisteredExternalRoot: () => true,
    onPickDirectory: vi.fn(async () => '/Users/me/Books'),
  });
  fireEvent.click(screen.getByLabelText('Choose a folder'));
  await screen.findByText('/Users/me/Books');
  fireEvent.click(screen.getByText('OK'));
  // `autoImport: false` makes the library page drop the folder from the watch list.
  expect(props.onConfirm).toHaveBeenCalledWith(
    expect.objectContaining({ directory: '/Users/me/Books', autoImport: true }),
  );
});
