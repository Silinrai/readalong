const MODIFIERS = new Set(['ctrl', 'cmd', 'alt', 'opt', 'altgr', 'shift', 'meta']);

export type ShortcutEventLike = Pick<
  KeyboardEvent,
  'key' | 'ctrlKey' | 'altKey' | 'metaKey' | 'shiftKey'
> & { altGraphKey?: boolean };

type KeyboardShortcutEventLike = ShortcutEventLike & {
  // Only AltGraph is ever queried; the narrow key also accepts React's
  // KeyboardEvent, whose getModifierState takes a ModifierKey union.
  getModifierState?: (key: 'AltGraph') => boolean;
};

const parseShortcut = (shortcut: string) => {
  const keys = shortcut.toLowerCase().split('+');
  const shiftKey = keys.includes('shift');
  const key = keys.find((part) => !MODIFIERS.has(part));
  return {
    ctrlKey: keys.includes('ctrl'),
    altKey: keys.includes('alt') || keys.includes('opt'),
    altGraphKey: keys.includes('altgr'),
    metaKey: keys.includes('meta') || keys.includes('cmd'),
    shiftKey,
    key: shiftKey && key === '=' ? 'plus' : key,
  };
};

// Whether a keyboard event matches any of the given shortcut strings. `alt`/`opt`
// and `cmd`/`meta` are treated as equivalent, matching how shortcuts are authored.
export const matchesShortcut = (event: KeyboardShortcutEventLike, keys: string[]): boolean => {
  const key = event.key === '+' ? 'plus' : event.key.toLowerCase();
  const altGraphKey = !!event.altGraphKey || event.getModifierState?.('AltGraph') === true;
  return keys.some((shortcut) => {
    const parsed = parseShortcut(shortcut);
    return (
      parsed.key === key &&
      parsed.ctrlKey === (altGraphKey ? false : event.ctrlKey) &&
      parsed.altKey === (altGraphKey ? false : event.altKey) &&
      parsed.altGraphKey === altGraphKey &&
      parsed.metaKey === event.metaKey &&
      parsed.shiftKey === event.shiftKey
    );
  });
};

const serializeShortcut = (
  key: string,
  event: Pick<ShortcutEventLike, 'ctrlKey' | 'altKey' | 'metaKey' | 'shiftKey'> & {
    altGraphKey?: boolean;
  },
): string => {
  const altGraphKey = !!event.altGraphKey;
  const modifiers = [
    !altGraphKey && event.ctrlKey ? 'ctrl' : null,
    !altGraphKey && event.altKey ? 'alt' : null,
    altGraphKey ? 'altgr' : null,
    event.shiftKey ? 'shift' : null,
    event.metaKey ? 'meta' : null,
  ].filter((modifier): modifier is string => modifier !== null);
  const baseKey = key === '+' ? 'plus' : key;
  return [...modifiers, baseKey].join('+');
};

export const normalizeShortcut = (shortcut: string): string => {
  const parsed = parseShortcut(shortcut);
  if (!parsed.key) return shortcut.toLowerCase();
  return serializeShortcut(parsed.key, parsed).toLowerCase();
};

const MAC_MODIFIERS = new Set(['cmd', 'opt']);
const OTHER_MODIFIERS = new Set(['ctrl', 'alt']);

const hasModifier = (key: string, modifiers: Set<string>): boolean => {
  const parts = key.split('+');
  return parts.some((p) => modifiers.has(p.toLowerCase()));
};

export const filterPlatformKeys = (keys: string[], isMac: boolean): string[] => {
  const preferred = isMac ? MAC_MODIFIERS : OTHER_MODIFIERS;
  const excluded = isMac ? OTHER_MODIFIERS : MAC_MODIFIERS;

  const platformKeys = keys.filter((k) => hasModifier(k, preferred));
  const agnosticKeys = keys.filter((k) => !hasModifier(k, preferred) && !hasModifier(k, excluded));

  if (platformKeys.length > 0 || agnosticKeys.length > 0) {
    return [...agnosticKeys, ...platformKeys];
  }

  // Fallback: return all keys if none match
  return keys;
};
