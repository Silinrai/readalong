// @vitest-environment happy-dom
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  login: vi.fn(),
  abs: vi.fn(async () => true),
  pull: vi.fn(async () => true),
  load: vi.fn(async () => [{ hash: 'book-1' }]),
  setLibrary: vi.fn(),
  dispatched: [] as { event: string; detail: unknown }[],
  queueCheck: vi.fn(async () => {}),
  stages: [] as (() => Promise<void>)[],
}));

// Readalong never signs in from pull-to-refresh: if anything still called
// navigateToLogin, these tests would see it.
vi.mock('@/utils/nav', () => ({ navigateToLogin: (...args: unknown[]) => h.login(...args) }));
vi.mock('@/context/EnvContext', () => ({
  useEnv: () => ({
    envConfig: { getAppService: async () => ({ loadLibraryBooks: h.load }) },
  }),
}));
vi.mock('@/hooks/useTranslation', () => ({ useTranslation: () => (s: string) => s }));
vi.mock('@/store/libraryStore', () => ({
  useLibraryStore: { getState: () => ({ setLibrary: h.setLibrary }) },
}));
vi.mock('@/utils/event', () => ({
  eventDispatcher: {
    dispatch: vi.fn(async (event: string, detail: unknown) => {
      h.dispatched.push({ event, detail });
      if (event === 'readalong-queue-import-now') await h.queueCheck();
    }),
  },
}));
vi.mock('@/hooks/useABSSync', () => ({ useABSSync: () => ({ checkABSServers: h.abs }) }));
vi.mock('@/hooks/usePullToRefresh', () => ({
  usePullToRefresh: (_ref: unknown, ...stages: (() => Promise<void>)[]) => {
    h.stages = stages;
  },
}));

import { useLibraryRefresh } from '@/app/library/hooks/useLibraryRefresh';

beforeEach(() => {
  vi.clearAllMocks();
  h.dispatched = [];
});
afterEach(() => cleanup());

for (const stage of [0, 1]) {
  describe(`pull-to-refresh stage ${stage + 1}`, () => {
    const refresh = async () => {
      renderHook(() => useLibraryRefresh({ current: null }, h.pull));
      await act(() => h.stages[stage]!());
    };

    it('never asks to sign in', async () => {
      await refresh();
      expect(h.login).not.toHaveBeenCalled();
    });

    it('reloads the books on this device', async () => {
      await refresh();
      expect(h.load).toHaveBeenCalled();
      expect(h.setLibrary).toHaveBeenCalledWith([{ hash: 'book-1' }]);
    });

    it('asks the PC for new and updated audiobooks, and waits for it', async () => {
      let checked = false;
      h.queueCheck.mockImplementationOnce(async () => {
        await new Promise((r) => setTimeout(r, 5));
        checked = true;
      });
      await refresh();
      expect(h.dispatched.map((d) => d.event)).toContain('readalong-queue-import-now');
      expect(checked).toBe(true);
    });

    it('runs the connected syncs', async () => {
      await refresh();
      expect(h.pull).toHaveBeenCalled();
      expect(h.abs).toHaveBeenCalled();
    });

    it('says so when Drive or Audiobookshelf could not be synced', async () => {
      const warned = () => h.dispatched.some((d) => d.event === 'toast');
      await refresh();
      expect(warned()).toBe(false);
      h.pull.mockResolvedValueOnce(false);
      await refresh();
      expect(warned()).toBe(true);
      h.dispatched = [];
      h.abs.mockResolvedValueOnce(false);
      await refresh();
      expect(warned()).toBe(true);
    });

    it('one source failing does not stop the rest, and says so', async () => {
      h.pull.mockRejectedValueOnce(new Error('expired sign-in'));
      h.queueCheck.mockRejectedValueOnce(new Error('PC off'));
      await refresh();
      expect(h.setLibrary).toHaveBeenCalled();
      expect(h.abs).toHaveBeenCalled();
      expect(h.login).not.toHaveBeenCalled();
      const toast = h.dispatched.find((d) => d.event === 'toast');
      expect(toast?.detail).toMatchObject({ type: 'warning' });
    });
  });
}
