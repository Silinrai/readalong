// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { HlcGenerator } from '@/libs/crdt';
import { useSettingsStore } from '@/store/settingsStore';
import type { EnvConfigType } from '@/services/environment';
import type { SystemSettings } from '@/types/settings';
import { DEFAULT_SYSTEM_SETTINGS } from '@/services/constants';
import { bookshelfSchema, createBookshelf } from '@/services/bookshelves/definitions';
import { mergeBookshelfStates, readBookshelves } from '@/services/bookshelves/state';
import {
  replayBookshelfOperations,
  saveBookshelfDraft,
  updateBookshelf,
} from '@/services/bookshelves/persistence';
import { readPendingBookshelves } from '@/services/bookshelves/journal';

const mocks = vi.hoisted(() => ({
  userId: 'account',
  connected: false,
  markDirty: vi.fn(),
  saveSettings: vi.fn().mockResolvedValue(undefined),
}));
const hlc = new HlcGenerator('device');
vi.mock('@/services/sync/replicaSync', () => ({
  getReplicaSync: () => (mocks.connected ? { hlc, manager: { markDirty: mocks.markDirty } } : null),
}));
const env = {} as EnvConfigType;
beforeEach(() => {
  localStorage.clear();
  mocks.userId = 'account';
  localStorage.setItem('user', JSON.stringify({ id: mocks.userId }));
  mocks.connected = false;
  mocks.markDirty.mockClear();
  mocks.saveSettings.mockClear();
  useSettingsStore.setState({
    settings: { ...DEFAULT_SYSTEM_SETTINGS, replicaDeviceId: 'device' } as SystemSettings,
    saveSettings: mocks.saveSettings,
  });
});
describe('bookshelf persistence and sync integration', () => {
  it('exposes planned revision stamps before writing settings, HLC or journal rows', async () => {
    const base = readBookshelves(useSettingsStore.getState().settings);
    const entries = () =>
      Array.from({ length: localStorage.length }, (_, index) => {
        const key = localStorage.key(index)!;
        return [key, localStorage.getItem(key)];
      });
    const previous = entries();
    const settings = useSettingsStore.getState().settings;
    const prepared = vi.fn((state) => {
      expect(state.rows['default']?.fields_jsonb['definition']?.t).toBeDefined();
      expect(entries()).toEqual(previous);
      throw new Error('intent unavailable');
    });
    await expect(
      saveBookshelfDraft(
        env,
        base,
        base.map((s) => (s.id === 'default' ? { ...s, useGlobalSort: false } : s)),
        prepared,
      ),
    ).rejects.toThrow('intent unavailable');
    expect(prepared).toHaveBeenCalledTimes(1);
    expect(useSettingsStore.getState().settings).toBe(settings);
    expect(entries()).toEqual(previous);
    expect(mocks.saveSettings).not.toHaveBeenCalled();
  });
  it.each([
    false,
    true,
  ])('recovers a whole order after a crash interrupts chunk journal writes (anonymous: %s)', async (anonymous) => {
    if (anonymous) {
      localStorage.removeItem('user');
      mocks.userId = '';
    }
    const ids = Array.from({ length: 600 }, (_, i) => `b:${i.toString(16).padStart(32, '0')}`);
    await updateBookshelf(env, 'default', (shelf) => ({
      ...shelf,
      manualOrder: { 'group:': ids },
    }));
    const previous = JSON.parse(JSON.stringify(useSettingsStore.getState().settings));
    const storage = localStorage;
    const write = storage.setItem.bind(storage);
    let count = 0;
    const interrupted = vi.fn((key: string, value: string) => {
      if (key.startsWith('readalong.bookshelf.pending.v1:') && ++count === 2)
        throw new DOMException('Interrupted write', 'QuotaExceededError');
      write(key, value);
    });
    // happy-dom binds Storage methods before this test installs its failure;
    // a prototype spy would miss those calls. Delegate to the real storage.
    vi.stubGlobal('localStorage', {
      getItem: storage.getItem.bind(storage),
      setItem: interrupted,
      removeItem: storage.removeItem.bind(storage),
      clear: storage.clear.bind(storage),
      key: storage.key.bind(storage),
      get length() {
        return storage.length;
      },
    });
    try {
      await expect(
        updateBookshelf(env, 'default', (shelf) => ({
          ...shelf,
          manualOrder: { 'group:': [...ids].reverse() },
        })),
      ).rejects.toThrow('Interrupted write');
    } finally {
      vi.unstubAllGlobals();
    }
    useSettingsStore.setState({ settings: previous });
    await replayBookshelfOperations(env);
    expect(
      readBookshelves(useSettingsStore.getState().settings).find((shelf) => shelf.id === 'default')
        ?.manualOrder?.['group:'],
    ).toEqual([...ids].reverse());
    expect(
      Array.from({ length: localStorage.length }, (_, index) => localStorage.key(index)).some(
        (key) => key?.startsWith('readalong.bookshelf.batch.v1:'),
      ),
    ).toBe(false);
    if (anonymous) {
      mocks.userId = 'account';
      localStorage.setItem('user', JSON.stringify({ id: 'account' }));
      mocks.connected = true;
      await replayBookshelfOperations(env);
      expect(
        readBookshelves(useSettingsStore.getState().settings).find(
          (shelf) => shelf.id === 'default',
        )?.manualOrder?.['group:'],
      ).toEqual([...ids].reverse());
    }
  });

  it('saves the order of 2000 books without exceeding the replica row size cap', async () => {
    const ids = Array.from({ length: 2000 }, (_, i) => `b:${i.toString(16).padStart(32, '0')}`);
    await expect(
      updateBookshelf(env, 'default', (shelf) => ({ ...shelf, manualOrder: { 'group:': ids } })),
    ).resolves.toBeUndefined();
    const saved = readBookshelves(useSettingsStore.getState().settings);
    expect(saved.find((shelf) => shelf.id === 'default')?.manualOrder?.['group:']).toEqual(ids);
    expect(saved).toHaveLength(5);
    expect(bookshelfSchema.safeParse(saved.find((shelf) => shelf.id === 'default')).success).toBe(
      true,
    );
    for (const row of Object.values(useSettingsStore.getState().settings.bookshelves?.rows ?? {})) {
      expect(new TextEncoder().encode(JSON.stringify(row.fields_jsonb)).length).toBeLessThan(65536);
    }
  });

  it('discards anonymous shelves created and deleted locally, including stale cached state', async () => {
    localStorage.removeItem('user');
    mocks.userId = '';
    const base = readBookshelves(useSettingsStore.getState().settings);
    const custom = createBookshelf('Never published');
    await saveBookshelfDraft(env, base, [...base, custom]);
    const cached = useSettingsStore.getState().settings.bookshelves;
    await saveBookshelfDraft(env, [...base, custom], base);
    expect(readPendingBookshelves()).toEqual([]);
    expect(useSettingsStore.getState().settings.bookshelves?.rows[custom.id]).toBeUndefined();
    expect(mergeBookshelfStates(cached).rows[custom.id]).toBeUndefined();
    expect(readBookshelves({ bookshelves: cached }).some((s) => s.id === custom.id)).toBe(false);
    mocks.userId = 'account';
    mocks.connected = true;
    await replayBookshelfOperations(env);
    expect(mocks.markDirty).not.toHaveBeenCalled();
  });

  it('does not resurrect a discarded shelf from a stale editor', async () => {
    localStorage.removeItem('user');
    const base = readBookshelves(useSettingsStore.getState().settings);
    const custom = createBookshelf('Discarded');
    await saveBookshelfDraft(env, base, [...base, custom]);
    await saveBookshelfDraft(env, [...base, custom], base);
    await saveBookshelfDraft(env, [...base, custom], [...base, { ...custom, name: 'Stale edit' }]);
    expect(readPendingBookshelves()).toEqual([]);
    expect(useSettingsStore.getState().settings.bookshelves?.rows[custom.id]).toBeUndefined();
  });

  it('keeps thousands of anonymous create/delete cycles bounded', async () => {
    localStorage.removeItem('user');
    const base = readBookshelves(useSettingsStore.getState().settings);
    for (let i = 0; i < 1000; i++) {
      const custom = createBookshelf(`Temporary ${i}`);
      await saveBookshelfDraft(env, base, [...base, custom]);
      await saveBookshelfDraft(env, [...base, custom], base);
    }
    expect(readPendingBookshelves()).toEqual([]);
    expect(Object.keys(useSettingsStore.getState().settings.bookshelves?.rows || {})).toEqual([]);
    expect(localStorage.length).toBe(1); // Only the logical clock remains.
  });
  it('persists a draft once per autosave', async () => {
    const base = readBookshelves(useSettingsStore.getState().settings);
    mocks.connected = true;
    await saveBookshelfDraft(env, base, [createBookshelf('Once'), ...base]);
    expect(mocks.saveSettings).toHaveBeenCalledOnce();
  });
});
