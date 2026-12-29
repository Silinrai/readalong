import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, test, vi } from 'vitest';

vi.mock('@tauri-apps/plugin-http', () => ({ fetch: vi.fn() }));
vi.mock('@/services/environment', async (orig) => ({
  ...(await orig<typeof import('@/services/environment')>()),
  isTauriAppPlatform: () => true,
}));
vi.mock('@/context/EnvContext', () => {
  const appService = {
    isAndroidApp: true,
    isMobileApp: true,
    // What tauri-plugin-dialog's DialogPlugin.kt does on RESULT_CANCELED:
    // invoke.reject(...), which reaches JS as a plain string.
    selectFiles: () => Promise.reject('File picker cancelled'),
  };
  return { useEnv: () => ({ appService }) };
});
vi.mock('@/hooks/useTranslation', () => ({ useTranslation: () => (s: string) => s }));
vi.mock('@/readalong/audiobookQueue/useQueueConnection', () => ({ useQueueClient: () => ({}) }));
vi.mock('@/components/Dialog', () => ({
  default: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));

import CombineAudiobookDialog from '@/readalong/audiobookQueue/CombineAudiobookDialog';

describe('Combine Audiobook: backing out of the Android picker', () => {
  afterEach(cleanup);
  test.each(['Choose EPUB', 'Choose Audiobook'])('%s shows no error', async (name) => {
    render(<CombineAudiobookDialog isOpen onClose={() => {}} onOpenQueue={() => {}} />);
    fireEvent.click(screen.getByRole('button', { name }));
    await act(async () => void (await new Promise((r) => setTimeout(r, 20))));
    expect(screen.queryByRole('alert')?.textContent ?? '').toBe('');
  });
});
