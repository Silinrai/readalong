import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';

vi.mock('@tauri-apps/plugin-http', () => ({ fetch: vi.fn() }));
vi.mock('@/hooks/useTranslation', () => ({
  useTranslation: () => (s: string, o?: Record<string, string>) =>
    s.replace(/\{\{(\w+)\}\}/g, (_m, k: string) => o?.[k] ?? ''),
}));
const client = {
  profiles: async () => ['Ann', 'Bob'].map((name) => ({ id: name, name })),
  profileAudioUrl: (id: string) => id,
};
vi.mock('@/readalong/audiobookQueue/useQueueConnection', () => ({ useQueueClient: () => client }));
vi.mock('@/components/Dialog', () => ({
  default: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));

import GenerateAudiobooksDialog from '@/readalong/audiobookQueue/GenerateAudiobooksDialog';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

test('switching to another voice keeps it shown as playing when the first one stops', async () => {
  const stops: (() => void)[] = [];
  vi.stubGlobal(
    'Audio',
    class {
      pause() {}
      play = () => new Promise<void>((_resolve, reject) => stops.push(() => reject(new Error())));
    },
  );
  render(<GenerateAudiobooksDialog isOpen books={[]} onClose={() => {}} onOpenQueue={() => {}} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Preview Ann' }));
  fireEvent.click(screen.getByRole('button', { name: 'Preview Bob' }));
  await act(async () => stops[0]!()); // pausing a voice that was loading rejects its play()
  expect(screen.getByRole('button', { name: 'Stop Preview' })).toBeTruthy();
});
