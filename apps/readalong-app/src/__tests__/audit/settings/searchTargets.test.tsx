// @vitest-environment happy-dom
// A setting picked in Search Settings must open the tab it is on.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { useSettingsStore } from '@/store/settingsStore';
import { buildCommandRegistry, searchCommands } from '@/services/commandRegistry';

const panel = vi.hoisted(() => (name: string) => ({ default: () => `${name} panel` }));
vi.mock('@/context/EnvContext', () => ({ useEnv: () => ({ envConfig: {}, appService: {} }) }));
vi.mock('@/hooks/useTranslation', () => ({ useTranslation: () => (s: string) => s }));
vi.mock('@/components/command-palette', () => ({ useCommandPalette: () => ({ open: vi.fn() }) }));
vi.mock('@/components/Dropdown', () => ({ default: () => null }));
vi.mock('@/components/Dialog', () => ({
  default: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));
vi.mock('@/components/settings/DialogMenu', () => ({ default: () => null }));
vi.mock('@/components/settings/FontPanel', () => panel('Font'));
vi.mock('@/components/settings/LayoutPanel', () => panel('Layout'));
vi.mock('@/components/settings/ThemePanel', () => panel('Theme'));
vi.mock('@/components/settings/ControlPanel', () => panel('Control'));
vi.mock('@/components/settings/TTSPanel', () => panel('TTS'));
vi.mock('@/components/settings/LangPanel', () => panel('Language'));
vi.mock('@/components/settings/IntegrationsPanel', () => panel('Integrations'));
vi.mock('@/components/settings/MiscPanel', () => panel('Custom'));
vi.mock('@/readalong/settings/ReadalongMiscPanel', () => panel('Misc'));

import SettingsDialog from '@/components/settings/SettingsDialog';

afterEach(() => {
  cleanup();
  localStorage.clear();
});

const commands = buildCommandRegistry({
  _: (s) => s,
  openSettingsPanel: vi.fn(),
  toggleTheme: vi.fn(),
  toggleFullscreen: vi.fn(),
  toggleAlwaysOnTop: vi.fn(),
  toggleScreenWakeLock: vi.fn(),
  reloadPage: vi.fn(),
  toggleOpenLastBooks: vi.fn(),
  showAbout: vi.fn(),
  isDesktop: false,
});

describe('Search Settings', () => {
  it.each([
    ['settings.color.backgroundTexture', 'Theme panel'],
    ['settings.layout.showHeader', 'Layout panel'],
    ['settings.tts.voices', 'TTS panel'],
  ])('%s opens the %s', async (id, text) => {
    useSettingsStore.setState({ activeSettingsItemId: id });
    render(<SettingsDialog bookKey='' />);
    await waitFor(() => expect(screen.getByText(text)).toBeTruthy(), { timeout: 500 });
  });

  it.each([
    'tap zones',
    'status bar while reading',
    'night texture',
    'text shadow',
  ])('finds "%s"', (query) => {
    const found = searchCommands(query, commands).map(({ item }) => item.localizedLabel);
    expect(found.join('|').toLowerCase()).toContain(query);
  });

  it.each([
    ['dictionaries', 'Manage Dictionaries'],
    ['cache', 'Audio Cache'],
    ['scrollbar', 'Hide Scrollbar'],
  ])('lists only settings about "%s"', (query, label) => {
    expect(searchCommands(query, commands).map(({ item }) => item.localizedLabel)).toEqual([label]);
  });

  it('still falls back to a loose match', () => {
    const found = searchCommands('hyphnation', commands).map(({ item }) => item.localizedLabel);
    expect(found).toContain('Hyphenation');
  });
});
