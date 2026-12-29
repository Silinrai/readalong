import { afterEach, beforeEach, describe, expect, type Mock, test, vi } from 'vitest';

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn(), addPluginListener: vi.fn() }));
vi.mock('@tauri-apps/api/path', () => ({
  appCacheDir: vi.fn(async () => '/cache'),
  join: vi.fn(async (...parts: string[]) => parts.join('/')),
}));
vi.mock('@tauri-apps/plugin-fs', () => ({
  BaseDirectory: { Temp: 1, AppCache: 2 },
  writeFile: vi.fn(async () => undefined),
  remove: vi.fn(async () => undefined),
}));
vi.mock('@/utils/misc', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/utils/misc')>()),
  getOSPlatform: () => 'android',
}));

import { addPluginListener, invoke, type PluginListener } from '@tauri-apps/api/core';
import type { BookDoc } from '@/libs/document';
import type { TTSController } from '@/services/tts/TTSController';
import type { TTSMessageEvent } from '@/services/tts/TTSClient';
import type { AppService } from '@/types/system';
import {
  loadMediaOverlaySection,
  type MediaOverlaySection,
} from '@/services/tts/mediaOverlay/MediaOverlaySection';
import { MediaOverlayClient } from '@/services/tts/mediaOverlay/MediaOverlayClient';
import { NativeNarrationPlayer } from '@/services/tts/mediaOverlay/NativeNarrationPlayer';

const SESSION = 11;
const native = {
  items: [] as string[],
  current: -1,
  positionMs: 0,
  playing: false,
  // The item the playlist ended on, reported once nothing is current.
  endedIndex: -1,
};
let calls: string[] = [];
let emit: ((event: unknown) => void) | null = null;
// Runs inside the next native `load`, before the plugin handles it.
let beforeLoad: (() => void) | null = null;
// Holds back the next position read's reply, taken before it waits.
let positionGate: Promise<void> | null = null;

const file = (path: unknown) => String(path).split('/').pop();
const currentFile = () => file(native.items[native.current]);

const fakeInvoke = async (command: string, args?: unknown): Promise<unknown> => {
  const p = (args as { payload?: Record<string, unknown> })?.payload ?? {};
  if (command === 'plugin:native-tts|playout_position') {
    const pos = {
      session: SESSION,
      index: native.current,
      positionMs: native.positionMs,
      playing: native.playing,
      ...(native.current < 0 && native.endedIndex >= 0 ? { endedIndex: native.endedIndex } : {}),
    };
    const gate = positionGate;
    positionGate = null;
    if (gate) await gate;
    return pos;
  }
  switch (p['action']) {
    case 'start-session':
      Object.assign(native, { items: [], current: -1, positionMs: 0, playing: false });
      return { session: SESSION };
    case 'load': {
      beforeLoad?.();
      beforeLoad = null;
      const path = String(p['path']);
      const index = native.items.indexOf(path);
      native.items = index >= 0 ? native.items.slice(index) : [path];
      native.current = 0;
      native.positionMs = Number(p['positionMs'] ?? 0);
      calls.push(`load ${file(path)}`);
      return { session: SESSION };
    }
    case 'queue': {
      const path = String(p['path']);
      if (!native.items.length) throw new Error('nothing loaded to queue after');
      if (!native.items.includes(path)) {
        const last = native.items.length - 1;
        const keep = Math.min(last, native.current < 0 ? last : native.current);
        native.items = native.items.slice(keep);
        if (native.current >= 0) native.current -= keep;
        native.items.push(path);
      }
      calls.push(`queue ${file(path)}`);
      return { session: SESSION };
    }
    case 'seek':
      native.positionMs = Number(p['positionMs']);
      calls.push(`seek ${currentFile()} ${native.positionMs / 1000}s`);
      return { session: null };
    case 'resume':
      native.playing = true;
      return { session: null };
    case 'pause':
      native.playing = false;
      return { session: null };
    default:
      return { session: null };
  }
};

// ExoPlayer crossed from the current file into the queued one by itself and
// is `ms` into it.
const rollOver = (ms: number, { deliverEvent = true } = {}) => {
  const previous = native.current;
  native.current = previous + 1;
  native.positionMs = ms;
  if (deliverEvent) emit!({ type: 'item-ended', session: SESSION, index: previous });
};

const smil = (audio: string) =>
  `<smil xmlns="http://www.w3.org/ns/SMIL"><body>
    <par><text src="x.xhtml#s1"/><audio src="${audio}" clipBegin="0s" clipEnd="6s"/></par>
    <par><text src="x.xhtml#s2"/><audio src="${audio}" clipBegin="6s" clipEnd="12s"/></par>
    <par><text src="x.xhtml#s3"/><audio src="${audio}" clipBegin="12s" clipEnd="18s"/></par>
  </body></smil>`;

// Stanza 3 recorded in a file of its own.
const splitSmil = (audio: string) =>
  `<smil xmlns="http://www.w3.org/ns/SMIL"><body>
    <par><text src="x.xhtml#s1"/><audio src="${audio}.mp3" clipBegin="0s" clipEnd="6s"/></par>
    <par><text src="x.xhtml#s2"/><audio src="${audio}.mp3" clipBegin="6s" clipEnd="12s"/></par>
    <par><text src="x.xhtml#s3"/><audio src="${audio}-c.mp3" clipBegin="0s" clipEnd="6s"/></par>
  </body></smil>`;

const loadSection = async (audio: string, split = false): Promise<MediaOverlaySection> => {
  const doc = new DOMParser().parseFromString(
    '<!DOCTYPE html><html><body><p id="s1">One.</p><p id="s2">Two.</p><p id="s3">Three.</p></body></html>',
    'text/html',
  );
  const book = {
    sections: [{ mediaOverlay: { href: 'poem.smil', id: 'smil' } }],
    loadText: async () => (split ? splitSmil(audio) : smil(audio)),
  } as unknown as BookDoc;
  return (await loadMediaOverlaySection(book, 0, doc, 'en'))!;
};

let client: MediaOverlayClient;
let marks: string[];
let resolvePath: Mock<(href: string) => Promise<string | null>>;

const start = async (platform: Partial<AppService> = { isAndroidApp: true }) => {
  const a = await loadSection('poem1.mp3');
  const b = await loadSection('poem2.mp3');
  marks = [];
  client = new MediaOverlayClient(
    {
      dispatchSpeakMark: vi.fn((mark: { name: string }) => marks.push(mark.name)),
    } as unknown as TTSController,
    platform as AppService,
  );
  await client.init();
  resolvePath = vi.fn(async (href: string) => `/books/hash/${href}`);
  client.attachSource({ loadBlob: vi.fn(async () => new Blob([new Uint8Array(8)])), resolvePath });
  client.setSection(a);
  return { a, b };
};

const drain = async (gen: AsyncGenerator<TTSMessageEvent>) => {
  const out: TTSMessageEvent[] = [];
  for await (const ev of gen) out.push(ev);
  return out;
};

const tick = (ms = 20) => new Promise((resolve) => setTimeout(resolve, ms));

// Play section A's last stanza, queue section B's file, and park the
// generator inside its wait for the clip end (where the controller keeps it).
const playLastStanzaOfA = async (a: MediaOverlaySection, b: MediaOverlaySection) => {
  const gen = client.speak(a.ssmlForBlock(2)!, new AbortController().signal);
  await gen.next(); // boundary for stanza 3 of poem1.mp3
  await client.preloadSection(b);
  const rest = drain(gen);
  await tick();
  return { rest };
};

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv('NEXT_PUBLIC_APP_PLATFORM', 'tauri');
  Object.assign(native, { items: [], current: -1, positionMs: 0, playing: false, endedIndex: -1 });
  calls = [];
  emit = null;
  beforeLoad = null;
  positionGate = null;
  vi.mocked(addPluginListener).mockImplementation(async (_plugin, _event, cb) => {
    emit = cb as (event: unknown) => void;
    return { unregister: vi.fn() } as unknown as PluginListener;
  });
  vi.mocked(invoke).mockImplementation(fakeInvoke as typeof invoke);
});

afterEach(async () => {
  await client?.shutdown();
  vi.unstubAllEnvs();
});

describe('Android narration: going back and seeking', () => {
  test('jumping back into the chapter before a native rollover plays it', async () => {
    const { a, b } = await start();
    const { rest } = await playLastStanzaOfA(a, b);
    rollOver(100);
    await rest;
    client.setSection(b);
    const abort = new AbortController();
    const inB = client.speak(b.ssmlForBlock(0)!, abort.signal);
    await inB.next();

    // The reader taps "previous chapter": a handover stop, then speak in A.
    abort.abort();
    await client.stop(true);
    client.setSection(a);
    marks = [];
    calls = [];
    const gen = client.speak(a.ssmlForBlock(1)!, new AbortController().signal);
    const first = await gen.next();
    expect(first.value).toMatchObject({ code: 'boundary' });
    expect(marks).toEqual([a.pars[1]!.markName]);
    expect(currentFile()).toBe('poem1.mp3');
  });

  test('a position read overtaken by a seek does not undo the seek', async () => {
    const { a } = await start();
    const gen = client.speak(a.ssmlForBlock(2)!, new AbortController().signal);
    await gen.next();
    native.positionMs = 14000;

    // The 250 ms poll reads 14 s; its reply lands while the seek is in flight.
    const player = new NativeNarrationPlayer({ isAndroidApp: true } as AppService);
    await player.loadPath('poem1.mp3', '/books/hash/poem1.mp3');
    native.positionMs = 14000;
    let release = () => {};
    positionGate = new Promise<void>((resolve) => (release = resolve));
    const poll = player.sync();
    const seek = player.seek(6);
    release();
    await Promise.all([poll, seek]);
    await player.play();
    // Reading 14 s here ends the 6-12 s clip at once: the sentence is skipped.
    expect(player.currentTime).toBeLessThan(7);
    await player.shutdown();
  });
});
