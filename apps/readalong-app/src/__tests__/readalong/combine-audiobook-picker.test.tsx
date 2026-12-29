import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, test, vi } from 'vitest';

const picked = vi.hoisted(() => ({ paths: [] as string[] }));

vi.mock('@tauri-apps/plugin-http', () => ({ fetch: vi.fn() }));
// Android: the picker returns content:// links; the name comes from the system.
vi.mock('@tauri-apps/api/path', () => ({
  basename: async (uri: string) => decodeURIComponent(uri.split('/').pop()!),
}));
vi.mock('@/services/environment', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/services/environment')>()),
  isTauriAppPlatform: () => true,
}));
vi.mock('@/context/EnvContext', () => {
  const appService = {
    isAndroidApp: true,
    isMobileApp: true,
    selectFiles: async () => picked.paths,
  };
  return { useEnv: () => ({ appService }) };
});
vi.mock('@/hooks/useTranslation', () => ({
  useTranslation: () => (s: string, o?: Record<string, string>) =>
    s.replace(/\{\{(\w+)\}\}/g, (_m, k: string) => o?.[k] ?? ''),
}));
vi.mock('@/readalong/audiobookQueue/useQueueConnection', () => ({
  useQueueClient: () => ({}),
}));
vi.mock('@/components/Dialog', () => ({
  default: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));

import CombineAudiobookDialog from '@/readalong/audiobookQueue/CombineAudiobookDialog';

const choose = (path: string) => {
  picked.paths = [path];
  render(<CombineAudiobookDialog isOpen onClose={() => {}} onOpenQueue={() => {}} />);
  fireEvent.click(screen.getByRole('button', { name: 'Choose Audiobook' }));
};

describe('Combine Audiobook picker', () => {
  afterEach(cleanup);

  test.each(['m4b', 'mp3', 'aac', 'opus'])('lists a picked .%s file', async (ext) => {
    choose(`content://media/Book.${ext}`);
    expect(await screen.findByText(`Book.${ext}`)).toBeTruthy();
  });

  test('says so when the phone hands back nothing', async () => {
    picked.paths = [];
    render(<CombineAudiobookDialog isOpen onClose={() => {}} onOpenQueue={() => {}} />);
    fireEvent.click(screen.getByRole('button', { name: 'Choose Audiobook' }));
    expect((await screen.findByRole('alert')).textContent).toContain('did not hand over');
  });

  test('lists a picked .m4a file', async () => {
    choose('content://media/Book.m4a');
    expect(await screen.findByText('Book.m4a')).toBeTruthy();
  });

  test('says why a file was refused instead of silently ignoring it', async () => {
    choose('content://media/Book.aax');
    expect((await screen.findByRole('alert')).textContent).toContain('Book.aax');
  });
});
