// @vitest-environment node
import { beforeEach, describe, expect, test } from 'vitest';
import { useFileSyncStore } from '@/store/fileSyncStore';

const reset = () =>
  useFileSyncStore.setState({ byKind: {}, activeKind: null, lastErrorByKind: {} });

describe('fileSyncStore', () => {
  beforeEach(reset);

  test('beginSync acquires the mutex and marks the backend syncing', () => {
    const { beginSync } = useFileSyncStore.getState();
    expect(beginSync('gdrive', 'Syncing 0 / 3')).toBe(true);
    const s = useFileSyncStore.getState();
    expect(s.activeKind).toBe('gdrive');
    expect(s.byKind.gdrive?.isSyncing).toBe(true);
    expect(s.byKind.gdrive?.progressLabel).toBe('Syncing 0 / 3');
  });

  test('endSync releases the lock and resets that backend to idle', () => {
    const { beginSync, endSync } = useFileSyncStore.getState();
    beginSync('gdrive', 'a');
    endSync('gdrive');
    const s = useFileSyncStore.getState();
    expect(s.activeKind).toBeNull();
    expect(s.byKind.gdrive?.isSyncing).toBe(false);
    // Lock is free again for any backend.
    expect(s.beginSync('gdrive', 'c')).toBe(true);
    expect(useFileSyncStore.getState().activeKind).toBe('gdrive');
  });

  test('updateProgress sets the label + detail for the active backend', () => {
    const { beginSync, updateProgress } = useFileSyncStore.getState();
    beginSync('gdrive', 'start');
    updateProgress('gdrive', 'Uploading 2 / 3', 'Project Hail Mary');
    const p = useFileSyncStore.getState().byKind.gdrive;
    expect(p?.progressLabel).toBe('Uploading 2 / 3');
    expect(p?.progressDetail).toBe('Project Hail Mary');
  });

  test('lastError is recorded per backend and survives endSync until cleared', () => {
    const { beginSync, setLastError, endSync } = useFileSyncStore.getState();
    beginSync('gdrive', 'a');
    setLastError('gdrive', 'AUTH_FAILED: 401');
    endSync('gdrive');
    // The health surface reads this after the run finished.
    expect(useFileSyncStore.getState().lastErrorByKind.gdrive).toBe('AUTH_FAILED: 401');
    // A later successful run clears it.
    setLastError('gdrive', null);
    expect(useFileSyncStore.getState().lastErrorByKind.gdrive).toBeNull();
  });
});

describe('fileSyncStore error reporting', () => {
  test('a sync error updates the health status and queues no popup', () => {
    useFileSyncStore.getState().setLastError('gdrive', 'GET failed with status 502');

    const state = useFileSyncStore.getState();
    expect(state.lastErrorByKind.gdrive).toBe('GET failed with status 502');
    // The error used to fill a report that opened a blocking "Sync failed"
    // dialog over whatever the user was doing. Nothing may queue one now.
    expect(state).not.toHaveProperty('reportByKind');
  });
});
