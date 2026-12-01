// Readalong: which PC voice the Generate Audiobooks dialog starts on. The
// voice used last time on this phone, if the PC still has it; otherwise the
// PC's default voice; otherwise the first one. Kept on this device only.
import type { VoiceProfile } from './types';

const KEY = 'readalong-queue-voice';

export const rememberVoice = (name: string) => {
  if (!name) return;
  try {
    localStorage.setItem(KEY, name);
  } catch {
    // Storage unavailable: the dialog starts on the default voice.
  }
};

const lastVoice = (): string | null => {
  try {
    return localStorage.getItem(KEY);
  } catch {
    return null;
  }
};

/** The voice to select. `avoid` (Voice Again: the book's current voice) is
 *  skipped when another voice is available. */
export const pickVoice = (profiles: VoiceProfile[], avoid?: string): string => {
  const usable = profiles.filter((p) => p.name !== avoid);
  const pool = usable.length ? usable : profiles;
  const last = lastVoice();
  return (pool.find((p) => p.name === last) ?? pool.find((p) => p.default) ?? pool[0])!.name;
};
