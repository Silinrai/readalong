// @vitest-environment happy-dom
import { describe, it, expect } from 'vitest';
import { filterPlatformKeys, matchesShortcut, normalizeShortcut } from '../../utils/shortcutKeys';

const evt = (
  key: string,
  modifiers: Partial<{
    ctrlKey: boolean;
    altKey: boolean;
    metaKey: boolean;
    shiftKey: boolean;
  }> = {},
) => ({
  key,
  ctrlKey: false,
  altKey: false,
  metaKey: false,
  shiftKey: false,
  ...modifiers,
});

describe('filterPlatformKeys', () => {
  it('on Mac, prefers cmd/opt keys over ctrl/alt', () => {
    expect(filterPlatformKeys(['ctrl+f', 'cmd+f'], true)).toEqual(['cmd+f']);
  });

  it('on non-Mac, prefers ctrl/alt keys over cmd/opt', () => {
    expect(filterPlatformKeys(['ctrl+f', 'cmd+f'], false)).toEqual(['ctrl+f']);
  });

  it('includes platform-agnostic keys on both platforms', () => {
    expect(filterPlatformKeys(['s'], true)).toEqual(['s']);
    expect(filterPlatformKeys(['s'], false)).toEqual(['s']);
  });

  it('on Mac, prefers opt over alt', () => {
    expect(filterPlatformKeys(['opt+ArrowLeft', 'alt+ArrowLeft'], true)).toEqual(['opt+ArrowLeft']);
  });

  it('on non-Mac, prefers alt over opt', () => {
    expect(filterPlatformKeys(['opt+ArrowLeft', 'alt+ArrowLeft'], false)).toEqual([
      'alt+ArrowLeft',
    ]);
  });

  it('returns all keys when none are platform-specific', () => {
    expect(filterPlatformKeys(['ArrowLeft', 'h', 'shift+ '], true)).toEqual([
      'ArrowLeft',
      'h',
      'shift+ ',
    ]);
  });

  it('mixes platform-specific and agnostic keys', () => {
    expect(filterPlatformKeys(['shift+f', 'ctrl+,', 'cmd+,'], true)).toEqual(['shift+f', 'cmd+,']);
    expect(filterPlatformKeys(['shift+f', 'ctrl+,', 'cmd+,'], false)).toEqual([
      'shift+f',
      'ctrl+,',
    ]);
  });
});

describe('matchesShortcut', () => {
  it('matches a shift+letter shortcut against an uppercased key event', () => {
    expect(matchesShortcut(evt('P', { shiftKey: true }), ['shift+p'])).toBe(true);
  });

  it('does not match when a required modifier is missing', () => {
    expect(matchesShortcut(evt('p'), ['shift+p'])).toBe(false);
  });

  it('does not match when an extra modifier is pressed', () => {
    expect(matchesShortcut(evt('P', { shiftKey: true, ctrlKey: true }), ['shift+p'])).toBe(false);
  });

  it('treats alt and opt as the same modifier', () => {
    expect(matchesShortcut(evt('p', { altKey: true }), ['alt+p'])).toBe(true);
    expect(matchesShortcut(evt('p', { altKey: true }), ['opt+p'])).toBe(true);
  });

  it('treats cmd and meta as the same modifier', () => {
    expect(matchesShortcut(evt('p', { metaKey: true }), ['cmd+p'])).toBe(true);
    expect(matchesShortcut(evt('p', { metaKey: true }), ['meta+p'])).toBe(true);
  });

  it('matches when any key in the list matches', () => {
    expect(matchesShortcut(evt('p', { altKey: true }), ['ctrl+p', 'cmd+p', 'alt+p'])).toBe(true);
  });

  it('matches symbol and space base keys', () => {
    expect(matchesShortcut(evt(']', { ctrlKey: true }), ['ctrl+]'])).toBe(true);
    expect(matchesShortcut(evt(' ', { shiftKey: true }), ['shift+ '])).toBe(true);
  });

  it('returns false for an empty key list', () => {
    expect(matchesShortcut(evt('p', { shiftKey: true }), [])).toBe(false);
  });

  // A raw KeyboardEvent reports AltGr only through getModifierState (Windows
  // also sets ctrl and alt), so callers that pass the event itself still match.
  it('reads AltGr from getModifierState when altGraphKey is not given', () => {
    const altGr = {
      ...evt('@', { ctrlKey: true, altKey: true }),
      getModifierState: (key: string) => key === 'AltGraph',
    };
    expect(matchesShortcut(altGr, ['altgr+@'])).toBe(true);
    expect(matchesShortcut(altGr, ['ctrl+alt+@'])).toBe(false);
  });
});

describe('shortcut recording', () => {
  it('matches layout-aware keyboard keys', () => {
    expect(matchesShortcut(evt('+', { shiftKey: true }), ['shift+plus'])).toBe(true);
    expect(matchesShortcut(evt('+', { shiftKey: true }), ['shift+='])).toBe(true);
    expect(normalizeShortcut('shift+=')).toBe(normalizeShortcut('shift+plus'));
    expect(
      matchesShortcut({ ...evt('@', { ctrlKey: true, altKey: true }), altGraphKey: true }, [
        'altgr+@',
      ]),
    ).toBe(true);
  });
});
