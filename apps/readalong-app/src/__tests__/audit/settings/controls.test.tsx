// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import type { ViewSettings } from '@/types/book';
import {
  DEFAULT_BOOK_FONT,
  DEFAULT_BOOK_LAYOUT,
  DEFAULT_BOOK_STYLE,
  DEFAULT_VIEW_CONFIG,
} from '@/services/constants';
import { capturePreset, presetMatches } from '@/readalong/readingPresets';
import { getStyles, type ThemeCode } from '@/utils/style';

vi.mock('@/hooks/useTranslation', () => ({ useTranslation: () => (s: string) => s }));

import NumberInput from '@/components/settings/NumberInput';
import ThemeModeSelector from '@/components/settings/theme/ThemeModeSelector';

afterEach(cleanup);

const settings = {
  ...DEFAULT_BOOK_LAYOUT,
  ...DEFAULT_BOOK_STYLE,
  ...DEFAULT_BOOK_FONT,
  ...DEFAULT_VIEW_CONFIG,
} as ViewSettings;

const Opacity = ({ initial, onChange }: { initial: number; onChange: (v: number) => void }) => {
  const [value, setValue] = useState(initial);
  return (
    <NumberInput
      label='Opacity'
      value={value}
      min={0.1}
      max={1}
      step={0.05}
      onChange={(v) => {
        setValue(v);
        onChange(v);
      }}
    />
  );
};

describe('NumberInput with a 0.05 step (header and footer opacity)', () => {
  it('goes down by one step on each press of Decrease', () => {
    const onChange = vi.fn();
    render(<Opacity initial={0.85} onChange={onChange} />);
    for (let i = 0; i < 3; i++) fireEvent.click(screen.getByLabelText('Decrease'));
    expect(onChange.mock.calls.map(([v]) => v)).toEqual([0.8, 0.75, 0.7]);
  });

  it('keeps the value when the field is only focused and left', () => {
    const onChange = vi.fn();
    render(<Opacity initial={0.85} onChange={onChange} />);
    fireEvent.blur(screen.getByDisplayValue('0.85'));
    expect(screen.getByDisplayValue('0.85')).toBeTruthy();
  });
});

describe('NumberInput typing', () => {
  it('keeps the old value when the field is emptied and left', () => {
    const onChange = vi.fn();
    render(<NumberInput label='Font Size' value={16} min={8} max={120} onChange={onChange} />);
    const input = screen.getByDisplayValue('16');
    fireEvent.change(input, { target: { value: '' } });
    fireEvent.blur(input);
    expect(onChange).not.toHaveBeenCalledWith(8);
  });

  it('accepts a typed negative number where the range allows it', () => {
    const onChange = vi.fn();
    render(<NumberInput label='Letter Spacing' value={0} min={-2} max={4} onChange={onChange} />);
    const input = screen.getByDisplayValue('0');
    fireEvent.change(input, { target: { value: '-1' } });
    fireEvent.blur(input);
    expect(onChange).toHaveBeenLastCalledWith(-1);
  });
});

describe('Theme Mode', () => {
  it.each(['light', 'dark'] as const)('tapping the mode already on (%s) only picks it', (mode) => {
    const onChange = vi.fn();
    const { container } = render(
      <ThemeModeSelector themeMode={mode} onThemeModeChange={onChange} />,
    );
    fireEvent.click(screen.getByLabelText(mode === 'light' ? 'Light Mode' : 'Dark Mode'));
    expect(onChange.mock.calls).toEqual([[mode]]);
    expect(container.ownerDocument.querySelector('audio, video')).toBeNull();
  });
});

describe('Night Texture', () => {
  it('reaches the page engine in dark mode when the day texture is None', () => {
    const theme = {
      bg: '#222222',
      fg: '#eeeeee',
      primary: '#88aaff',
      isDarkMode: true,
      palette: {},
    } as unknown as ThemeCode;
    const css = getStyles(
      { ...settings, backgroundTextureId: 'none', backgroundTextureIdDark: 'ra-night-paper' },
      theme,
    );
    // `none` makes the paginator paint an opaque page over the texture.
    expect(css).not.toMatch(/--bg-texture-id:\s*none/);
  });
});

describe('Saved looks', () => {
  it('shows a look as the current one right after saving it', () => {
    const look = { id: 'user-1', name: 'Mine', values: capturePreset(settings) };
    expect(presetMatches(look, settings)).toBe(true);
  });
});
