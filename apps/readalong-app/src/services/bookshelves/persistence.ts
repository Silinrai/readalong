import { isBuiltinBookshelf } from './definitions';
import type { BookshelfDefinition, BookshelfState, BookshelfReplicaRow } from '@/types/bookshelf';
import type { ReplicaRow } from '@/types/replica';
import type { EnvConfigType } from '@/services/environment';
import { useSettingsStore } from '@/store/settingsStore';
import { applyBookshelfDraft, mergeBookshelfStates, readBookshelves } from './state';
import {
  journalBookshelfOperation,
  journalBookshelfBatch,
  recoverBookshelfBatches,
  readPendingBookshelves,
  resolveLocalBookshelf,
} from './journal';
import {
  createBookshelfOrderRows,
  createBookshelfOrderModeRow,
  readBookshelfOrderModes,
} from './orderRecords';
import { HlcGenerator } from '@/libs/crdt';
import { LocalStorageHlcStore } from '@/libs/hlcStore';

let writes: Promise<void> = Promise.resolve();
const persistState = (env: EnvConfigType, state: BookshelfState): Promise<void> => {
  const store = useSettingsStore.getState();
  store.setSettings({
    ...store.settings,
    bookshelves: mergeBookshelfStates(store.settings.bookshelves, state),
  });
  const save = async () => {
    const latest = useSettingsStore.getState();
    await latest.saveSettings(env, latest.settings);
  };
  writes = writes.catch(() => {}).then(save);
  return writes;
};
export const replayBookshelfOperations = async (env: EnvConfigType) => {
  recoverBookshelfBatches();
  const pending = readPendingBookshelves();
  // Reapply the journal: a crash between journaling and saving settings
  // cannot lose the user's changes.
  if (pending.length) {
    let state: BookshelfState = { rows: {} };
    for (const row of pending)
      if (!row.user_id) state = mergeBookshelfStates(state, { rows: { [row.replica_id]: row } });
    await persistState(env, state);
  }
};
export const saveBookshelfDraft = async (
  env: EnvConfigType,
  base: BookshelfDefinition[],
  draft: BookshelfDefinition[],
  onPrepared?: (state: BookshelfState) => void,
) => {
  recoverBookshelfBatches();
  // Bookshelves are this device's own: rows carry no account.
  const userId = '';
  const { settings } = useSettingsStore.getState();
  const deviceId = settings.replicaDeviceId || 'local';
  const hlcStore = new LocalStorageHlcStore();
  const hlc = HlcGenerator.restore(hlcStore.load() || { physicalMs: 0, counter: 0 }, deviceId);
  for (const row of Object.values(settings.bookshelves?.rows || {})) hlc.observe(row.updated_at_ts);
  const applied = applyBookshelfDraft(
    settings.bookshelves || { rows: {} },
    base,
    draft,
    { userId, deviceId, next: () => hlc.next() },
    settings,
  );
  let state = applied.state;
  const operations = applied.operations;
  const orderOperations: ReplicaRow[] = [];
  const modes = readBookshelfOrderModes(Object.values(settings.bookshelves?.rows ?? {}));
  for (const shelf of draft) {
    const original = base.find((original) => original.id === shelf.id);
    const previous = original?.manualOrder;
    const active = shelf.sort.by === 'custom' && shelf.useGlobalSort === false;
    const wasActive = original?.sort.by === 'custom' && original.useGlobalSort === false;
    const definitionStamp = state.rows[shelf.id]?.fields_jsonb['definition']?.t ?? null;
    if (
      active !== !!wasActive ||
      (active && modes.get(shelf.id)?.definitionStamp !== definitionStamp)
    ) {
      orderOperations.push(
        createBookshelfOrderModeRow(shelf.id, active, definitionStamp, {
          userId,
          deviceId,
          next: () => hlc.next(),
        }),
      );
    }
    for (const scope of new Set([
      ...Object.keys(previous ?? {}),
      ...Object.keys(shelf.manualOrder ?? {}),
    ])) {
      const ids = shelf.manualOrder?.[scope] ?? [];
      if (JSON.stringify(ids) === JSON.stringify(previous?.[scope] ?? [])) continue;
      const rows = createBookshelfOrderRows(
        shelf.id,
        scope,
        ids,
        {
          userId,
          deviceId,
          next: () => hlc.next(),
        },
        shelf.manualOrderUpdatedAt?.[scope] ?? original?.manualOrderUpdatedAt?.[scope],
      );
      orderOperations.push(...rows);
    }
  }
  if (orderOperations.length) {
    operations.push(...orderOperations);
    state = mergeBookshelfStates(state, {
      rows: Object.fromEntries(orderOperations.map((row) => [row.replica_id, row])),
    });
  }
  if (!operations.length) {
    onPrepared?.(state);
    return;
  }
  const prepared: BookshelfReplicaRow[] = [];
  for (const row of operations) {
    const previous = settings.bookshelves?.rows[row.replica_id];
    // A stale editor must not recreate a local shelf discarded in another window.
    if (
      (previous?.localOnly && !resolveLocalBookshelf(previous)) ||
      (!previous &&
        !isBuiltinBookshelf(row.replica_id) &&
        base.some((s) => s.id === row.replica_id))
    ) {
      delete state.rows[row.replica_id];
      continue;
    }
    const localOnly =
      !userId &&
      !previous &&
      !isBuiltinBookshelf(row.replica_id) &&
      !base.some((shelf) => shelf.id === row.replica_id);
    prepared.push({
      ...row,
      ...(localOnly ? { localOnly: true as const } : {}),
    });
  }
  // Cross-file group moves journal the planned definition/mode stamps before
  // any row or settings write can make that revision durable.
  onPrepared?.(state);
  hlcStore.save(hlc.serialize());
  const journaled = orderOperations.length
    ? journalBookshelfBatch(prepared)
    : prepared.map(journalBookshelfOperation);
  prepared.forEach((row, index) => {
    const pending = journaled[index];
    if (pending) state.rows[row.replica_id] = pending;
    else delete state.rows[row.replica_id];
  });
  // The draft state already carries the journaled rows; persisting once is
  // enough (the editor autosaves on every keystroke).
  await persistState(env, state);
};
export const updateBookshelf = async (
  env: EnvConfigType,
  id: string,
  update: (shelf: BookshelfDefinition) => BookshelfDefinition,
) => {
  const base = readBookshelves(useSettingsStore.getState().settings);
  await saveBookshelfDraft(
    env,
    base,
    base.map((s) => (s.id === id ? update(s) : s)),
  );
};
