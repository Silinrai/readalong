// @vitest-environment happy-dom
// Opening Settings > Font must not write anything: it only shows values.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import { DEFAULT_BOOK_FONT } from '@/services/constants';
import type { ViewSettings } from '@/types/book';

const book = vi.hoisted(() => ({ settings: {} as Record<string, unknown> }));
const saveViewSettings = vi.hoisted(() =>
  vi.fn(async (_env: unknown, _key: string, name: string, value: unknown) => {
    book.settings[name] = value;
  }),
);

vi.mock('@/context/EnvContext', () => ({ useEnv: () => ({ envConfig: {}, appService: {} }) }));
vi.mock('@/hooks/useTranslation', () => ({ useTranslation: () => (s: string) => s }));
vi.mock('@/hooks/useResetSettings', () => ({ useResetViewSettings: () => vi.fn() }));
vi.mock('@/helpers/settings', () => ({ saveViewSettings }));
vi.mock('@/store/readerStore', () => {
  const state = () => ({ getView: () => null, getViewSettings: () => book.settings });
  return { useReaderStore: Object.assign(state, { getState: state }) };
});
vi.mock('@/store/settingsStore', () => ({
  useSettingsStore: () => ({
    settings: { globalViewSettings: DEFAULT_BOOK_FONT },
    fontPanelView: 'main-fonts',
    setFontPanelView: vi.fn(),
  }),
}));
const fonts = vi.hoisted(() => [] as string[]);
vi.mock('@/store/customFontStore', () => ({
  useCustomFontStore: () => ({ fonts, getFontFamilies: () => fonts }),
}));
vi.mock('@/components/settings/FontDropDown', () => ({ default: () => null }));
vi.mock('@/components/settings/CustomFonts', () => ({ default: () => null }));

import FontPanel from '@/components/settings/FontPanel';
import { getRelayoutQueue } from '@/readalong/useLiveRelayout';

beforeEach(() => {
  saveViewSettings.mockClear();
  book.settings = { ...DEFAULT_BOOK_FONT } as unknown as Record<string, unknown>;
});
afterEach(cleanup);

describe('opening Settings > Font', () => {
  it("does not save the open book's own values (they would become every book's)", async () => {
    // Set while on "Apply to This Book", then switched back to "All Books".
    book.settings = {
      ...DEFAULT_BOOK_FONT,
      defaultFontSize: 24,
      isGlobal: true,
    } as unknown as Record<string, unknown> & ViewSettings;
    render(<FontPanel bookKey='scope-1' onRegisterReset={vi.fn()} />);
    await getRelayoutQueue('scope-1').idle();
    expect(saveViewSettings.mock.calls.map((call) => `${call[2]}=${call[3]}`)).toEqual([]);
  });

  it('does not undo a slider change that is still waiting for its relayout', async () => {
    const queue = getRelayoutQueue('race-1');
    let release: () => void = () => {};
    queue.schedule('running', () => new Promise<void>((resolve) => (release = resolve)));
    await Promise.resolve();
    // The last step of a drag in Visual Options, then "More Settings".
    queue.schedule('defaultFontSize', () => saveViewSettings({}, 'race-1', 'defaultFontSize', 22));
    render(<FontPanel bookKey='race-1' onRegisterReset={vi.fn()} />);
    release();
    await queue.idle();
    expect(book.settings['defaultFontSize']).toBe(22);
  });
});
