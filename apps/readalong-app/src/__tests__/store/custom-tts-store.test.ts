// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { publishReplicaUpsert, publishReplicaDelete } = vi.hoisted(() => ({
  publishReplicaUpsert: vi.fn(),
  publishReplicaDelete: vi.fn(),
}));
vi.mock('@/services/sync/replicaPublish', () => ({ publishReplicaUpsert, publishReplicaDelete }));

import { getEnabledCustomTTSServices, useCustomTTSStore } from '@/store/customTTSStore';
import { useSettingsStore } from '@/store/settingsStore';
import type { CustomTTSService } from '@/types/customTTS';
import type { SystemSettings } from '@/types/settings';
import type { EnvConfigType } from '@/services/environment';

const input = { name: 'OpenAI', baseUrl: 'https://api.openai.com/v1', model: 'tts-1' };

const remote = (overrides: Partial<CustomTTSService> = {}): CustomTTSService => ({
  id: 's-1',
  ...input,
  name: 'Remote name',
  addedAt: 1,
  updatedAt: 2,
  ...overrides,
});

describe('customTTSStore', () => {
  let saveSettings: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    vi.clearAllMocks();
    saveSettings = vi.fn();
    useCustomTTSStore.setState({ services: [], loaded: false });
    useSettingsStore.setState({
      settings: {} as SystemSettings,
      setSettings: (s: SystemSettings) => useSettingsStore.setState({ settings: s }),
      saveSettings,
    } as unknown as ReturnType<typeof useSettingsStore.getState>);
  });

  it('persists live services only', async () => {
    const store = useCustomTTSStore.getState();
    const kept = store.addService(input);
    store.removeService(store.addService({ ...input, name: 'Gone' }).id);
    await store.saveCustomTTSServices({} as EnvConfigType);
    expect(useSettingsStore.getState().settings.customTTSServices).toEqual([kept]);
    expect(saveSettings).toHaveBeenCalled();
  });

  it('lists enabled services, reading settings before the store hydrates', () => {
    useSettingsStore.getState().settings.customTTSServices = [
      remote({ id: 'a' }),
      remote({ id: 'b', disabled: true }),
    ];
    expect(getEnabledCustomTTSServices().map((s) => s.id)).toEqual(['a']);
    useCustomTTSStore.setState({
      loaded: true,
      services: [remote({ id: 'c' }), remote({ id: 'd', deletedAt: 5 })],
    });
    expect(getEnabledCustomTTSServices().map((s) => s.id)).toEqual(['c']);
  });
});
