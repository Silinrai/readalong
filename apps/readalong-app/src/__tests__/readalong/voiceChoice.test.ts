import { beforeEach, describe, expect, it, vi } from 'vitest';

import { deletedVoice, pickVoice, rememberVoice } from '@/readalong/audiobookQueue/voiceChoice';
import { QueueClient } from '@/readalong/audiobookQueue/client';
import type { VoiceProfile } from '@/readalong/audiobookQueue/types';

const voice = (name: string, isDefault = false): VoiceProfile => ({
  id: name,
  name,
  kind: 'clone',
  language: 'English',
  description: '',
  default: isDefault,
});

const voices = [voice('Sunless'), voice('Nov 24', true), voice('Better')];

describe('which PC voice the send dialog starts on', () => {
  beforeEach(() => localStorage.clear());

  it("starts on the PC's default voice the first time", () => {
    expect(pickVoice(voices)).toBe('Nov 24');
  });

  it('starts on the voice used last time', () => {
    rememberVoice('Sunless');
    expect(pickVoice(voices)).toBe('Sunless');
  });

  it('falls back to the default when the remembered voice is gone', () => {
    rememberVoice('Deleted on the PC');
    expect(pickVoice(voices)).toBe('Nov 24');
  });

  it("Voice Again doesn't start on the book's current voice", () => {
    rememberVoice('Better');
    expect(pickVoice(voices, 'Better')).toBe('Nov 24');
    // The remembered voice is fine when it isn't the current one.
    expect(pickVoice(voices, 'Nov 24')).toBe('Better');
    localStorage.clear();
    expect(pickVoice(voices, 'Nov 24')).toBe('Sunless');
  });
});

describe('notice for a voice deleted on the PC', () => {
  beforeEach(() => localStorage.clear());

  it('names the voice used last time when the PC no longer has it', () => {
    rememberVoice('Deleted on the PC');
    expect(deletedVoice(voices)).toBe('Deleted on the PC');
  });

  it("Voice Again: names the book's voice when the PC no longer has it", () => {
    rememberVoice('Sunless');
    expect(deletedVoice(voices, 'Old narrator')).toBe('Old narrator');
    expect(deletedVoice(voices, 'Better')).toBeNull();
  });

  it('says nothing the first time, or when the voice is still there', () => {
    expect(deletedVoice(voices)).toBeNull();
    rememberVoice('Sunless');
    expect(deletedVoice(voices)).toBeNull();
  });

  it('says nothing without a voice list (the PC did not answer)', () => {
    rememberVoice('Sunless');
    expect(deletedVoice([], 'Old narrator')).toBeNull();
  });
});

describe('Voice Again request', () => {
  it('asks the PC to voice its copy in the chosen voice', async () => {
    const fetcher = vi.fn(async () => new Response(JSON.stringify({ jobs: [], created: true })));
    const client = new QueueClient('http://pc:3910', 'tok', fetcher as unknown as typeof fetch);
    await client.revoice('job1', 'Sunless', 5);
    const [url, init] = fetcher.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('http://pc:3910/api/jobs/job1/revoice');
    expect(init.method).toBe('POST');
    expect(JSON.parse(init.body as string)).toEqual({ profile: 'Sunless', priority: 5 });
    expect((init.headers as Record<string, string>)['Authorization']).toBe('Bearer tok');
  });
});
