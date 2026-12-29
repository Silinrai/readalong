// Readalong: a book's listening profile — its voice, speeds, pitch, narration
// volume and highlight — kept with the book, over a default for all books.
//
// Readalong already stores view settings per book; what was missing is that
// changing the speed also rewrote the default for every book, and nothing
// showed which of a book's settings were its own. Here the book's values are
// its own until the reader explicitly makes them the default, and "Use the
// defaults" brings a book back in line.
import type { ViewSettings } from '@/types/book';

export const SPEED_PRESETS = [0.75, 0.85, 1.0, 1.1, 1.2, 1.25, 1.5, 1.75, 2.0] as const;
export const PITCH_MIN = 0.5;
export const PITCH_MAX = 1.5;
export const PITCH_STEP = 0.05;

export const VOLUME_MIN = 0.2;
export const VOLUME_MAX = 1.0;

/** The view settings that make up a listening profile. */
export const PROFILE_KEYS = [
  'ttsVoice',
  'ttsUseNarration',
  'ttsRate',
  'ttsNarrationRate',
  'ttsPitch',
  'ttsNarrationVolume',
  'ttsHighlightOptions',
] as const satisfies readonly (keyof ViewSettings)[];

export type ProfileKey = (typeof PROFILE_KEYS)[number];

/**
 * What "Make These the Default" copies as is. The voice is kept per language
 * (TTSUtils), and reading by a synthetic voice stays this book's choice: as a
 * default it would silence every other book's narrator.
 */
export const DEFAULT_KEYS = PROFILE_KEYS.filter(
  (key) => key !== 'ttsVoice' && key !== 'ttsUseNarration',
);
export const clampPitch = (pitch: number): number =>
  Math.round(Math.min(PITCH_MAX, Math.max(PITCH_MIN, pitch)) * 100) / 100;

export const clampVolume = (volume: number): number =>
  Math.round(Math.min(VOLUME_MAX, Math.max(VOLUME_MIN, volume)) * 100) / 100;

const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/** The profile settings where this book differs from the default. */
export const ownSettings = (
  book: Partial<ViewSettings>,
  defaults: Partial<ViewSettings>,
): ProfileKey[] =>
  PROFILE_KEYS.filter((key) => book[key] !== undefined && !same(book[key], defaults[key]));

export const effectivePitch = (vs: Partial<ViewSettings> | null | undefined): number =>
  clampPitch(vs?.ttsPitch ?? 1);

export const effectiveNarrationVolume = (vs: Partial<ViewSettings> | null | undefined): number =>
  clampVolume(vs?.ttsNarrationVolume ?? 1);
