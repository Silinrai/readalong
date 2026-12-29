// @vitest-environment happy-dom
// Where a changed setting is written, and what asks before it deletes.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { DEFAULT_BOOK_FONT, DEFAULT_BOOK_LAYOUT, DEFAULT_VIEW_CONFIG } from '@/services/constants';
import type { EnvConfigType } from '@/services/environment';
import type { ViewSettings } from '@/types/book';
import type { SystemSettings } from '@/types/settings';

const saved = vi.hoisted(() => ({ files: [] as unknown[] }));
const env = vi.hoisted(() => {
  const appService = {
    saveSettings: async (settings: unknown) => {
      saved.files.push(JSON.parse(JSON.stringify(settings)));
    },
    deleteFont: vi.fn(),
  };
  return { appService, envConfig: { getAppService: async () => appService } };
});
vi.mock('@/context/EnvContext', () => ({ useEnv: () => env }));
vi.mock('@/hooks/useTranslation', () => ({ useTranslation: () => (s: string) => s }));

import ClearCustomFontsAlert from '@/components/settings/ClearCustomFontsAlert';
import DialogMenu from '@/components/settings/DialogMenu';
import LangPanel from '@/components/settings/LangPanel';
import { saveSysSettings, saveViewSettings } from '@/helpers/settings';
import { applyViewSettingsPatch } from '@/readalong/settingsPatch';
import { minMargin } from '@/readalong/visual/marginFields';
import { useCustomFontStore } from '@/store/customFontStore';
import { useReaderStore } from '@/store/readerStore';
import { useSettingsStore } from '@/store/settingsStore';

const envConfig = env.envConfig as unknown as EnvConfigType;
const base = {
  ...DEFAULT_BOOK_FONT,
  ...DEFAULT_BOOK_LAYOUT,
  ...DEFAULT_VIEW_CONFIG,
  isGlobal: true,
} as ViewSettings;
const settings = () => useSettingsStore.getState().settings;
const lastFile = () => saved.files.at(-1) as SystemSettings;

const openBooks = (books: Record<string, Partial<ViewSettings>>) => {
  const views = new Map(Object.entries(books).map(([key, own]) => [key, { ...base, ...own }]));
  useReaderStore.setState({
    bookKeys: [...views.keys()],
    getView: () => null,
    getViewState: () => null,
    getViewSettings: (key: string) => views.get(key) ?? null,
    setViewSettings: () => {},
  });
  return (key: string) => views.get(key)!;
};

beforeEach(() => {
  saved.files = [];
  useSettingsStore.setState({
    settings: { globalViewSettings: { ...base }, reduceMotion: false } as SystemSettings,
  });
});
afterEach(cleanup);

describe('"Apply to All Books"', () => {
  it.each([
    ['one setting', () => saveViewSettings(envConfig, 'a', 'lineHeight', 2.2)],
    ['several at once', () => applyViewSettingsPatch(envConfig, 'a', { lineHeight: 2.2 })],
  ])('leaves an open book set to "This Book" alone (%s)', async (_name, save) => {
    const book = openBooks({ a: {}, b: { isGlobal: false, lineHeight: 1.1 }, c: {} });
    await save();
    expect([book('a'), book('b'), book('c')].map((v) => v.lineHeight)).toEqual([2.2, 1.1, 2.2]);
    expect(lastFile().globalViewSettings.lineHeight).toBe(2.2);
  });
});

describe('an app setting', () => {
  it('reaches everything that watches the settings, and is saved', async () => {
    const before = settings();
    await saveSysSettings(envConfig, 'reduceMotion', true);
    expect(settings()).not.toBe(before);
    expect(before.reduceMotion).toBe(false);
    expect(lastFile().reduceMotion).toBe(true);
  });

  it('is not undone in the file by a page setting saved at the same time', async () => {
    openBooks({ a: {}, b: {} });
    await Promise.all([
      saveViewSettings(envConfig, 'a', 'lineHeight', 2.2),
      saveSysSettings(envConfig, 'reduceMotion', true),
    ]);
    expect(lastFile().reduceMotion).toBe(true);
    expect(lastFile().globalViewSettings.lineHeight).toBe(2.2);
  });
});

describe('Settings > Language', () => {
  it('is the app language even while the book is set to "This Book"', async () => {
    const book = openBooks({ a: { isGlobal: false } });
    render(<LangPanel bookKey='a' onRegisterReset={vi.fn()} />);
    fireEvent.change(screen.getByLabelText('Language'), { target: { value: 'de' } });
    await waitFor(() => expect(lastFile()?.globalViewSettings.uiLanguage).toBe('de'));
    expect(book('a').uiLanguage).toBe('de');
  });
});

describe('the Settings menu', () => {
  const menu = (activePanel: 'Font' | 'Integrations', onClear = vi.fn()) =>
    render(
      <DialogMenu
        bookKey=''
        activePanel={activePanel}
        onReset={vi.fn()}
        onClearCustomFonts={onClear}
        resetLabel='Reset this'
      />,
    );

  it('asks before it deletes the custom fonts', () => {
    const removeFont = vi.fn(() => true);
    useCustomFontStore.setState({
      getAllFonts: () => [{ id: 'f', name: 'F', path: 'f.ttf' }],
      removeFont,
      saveCustomFonts: vi.fn(),
    });
    const onClear = vi.fn();
    menu('Font', onClear);
    fireEvent.click(screen.getByText('Clear Custom Fonts'));
    expect(onClear).toHaveBeenCalled();
    expect(removeFont).not.toHaveBeenCalled();

    render(<ClearCustomFontsAlert onClose={vi.fn()} />);
    fireEvent.click(screen.getByText('Delete'));
    expect(removeFont).toHaveBeenCalledWith('f');
  });

  it('has no Reset on Integrations, which has nothing to reset', () => {
    menu('Integrations');
    expect(screen.queryByText('Reset this')).toBeNull();
  });
});

describe('the smallest margin', () => {
  const insets = { top: 40, bottom: 0 };
  it('may go into the camera inset beside a header, but not without one', () => {
    expect(minMargin({ ...base, showHeader: true }, 'top', insets, false)).toBe(-40);
    expect(minMargin({ ...base, showHeader: false }, 'top', insets, false)).toBe(0);
  });
  it('suits both sides when they are linked', () => {
    expect(minMargin({ ...base, showHeader: true }, 'top', insets, true)).toBe(0);
  });
});
