import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import { TTSController } from '@/services/tts/TTSController';
import { TTSUtils } from '@/services/tts/TTSUtils';
import type { TTSClient, TTSMessageEvent } from '@/services/tts/TTSClient';
import { loadMediaOverlaySection } from '@/services/tts/mediaOverlay/MediaOverlaySection';
import { MediaOverlayTTS } from '@/services/tts/mediaOverlay/MediaOverlayTTS';
import type { FoliateView } from '@/types/view';

const makeMockClient = (name: string, mediaClock: boolean): TTSClient => ({
  name,
  initialized: true,
  init: vi.fn().mockResolvedValue(true),
  shutdown: vi.fn().mockResolvedValue(undefined),
  speak: vi.fn().mockImplementation(async function* (): AsyncIterable<TTSMessageEvent> {
    yield { code: 'end', message: 'done' };
  }),
  pause: vi.fn().mockResolvedValue(true),
  resume: vi.fn().mockResolvedValue(true),
  stop: vi.fn().mockResolvedValue(undefined),
  setPrimaryLang: vi.fn(),
  setRate: vi.fn().mockResolvedValue(undefined),
  setPitch: vi.fn().mockResolvedValue(undefined),
  setVoice: vi.fn().mockResolvedValue(undefined),
  getAllVoices: vi.fn().mockResolvedValue([]),
  getVoices: vi.fn().mockResolvedValue([{ id: name, name, voices: [] }]),
  getGranularities: vi.fn().mockReturnValue(['sentence']),
  getCapabilities: vi.fn().mockReturnValue({
    wordBoundaries: false,
    mediaClock,
    gapControl: false,
    liveRateChange: false,
  }),
  getVoiceId: vi.fn().mockReturnValue(name),
  getSpeakingLang: vi.fn().mockReturnValue('en'),
});
vi.mock('@/services/tts/WebSpeechClient', () => ({
  WebSpeechClient: vi.fn().mockImplementation(function (this: Record<string, unknown>) {
    Object.assign(this, makeMockClient('web-speech', false));
  }),
}));
vi.mock('@/services/tts/EdgeTTSClient', () => ({
  DEFAULT_SENTENCE_GAP_SEC: 0.15,
  EdgeTTSClient: vi.fn().mockImplementation(function (this: Record<string, unknown>) {
    Object.assign(this, makeMockClient('edge-tts', true));
  }),
}));
vi.mock('@/services/tts/NativeTTSClient', () => ({
  NativeTTSClient: vi.fn().mockImplementation(function (this: Record<string, unknown>) {
    Object.assign(this, makeMockClient('native-tts', false));
  }),
}));
vi.mock('@/services/tts/TTSUtils', () => ({
  TTSUtils: {
    getPreferredClient: vi.fn().mockReturnValue('edge-tts'),
    getPreferredClientForLang: vi.fn().mockReturnValue(null),
    setPreferredClient: vi.fn(),
    setPreferredVoice: vi.fn(),
    getPreferredVoice: vi.fn().mockReturnValue(null),
  },
}));
vi.mock('foliate-js/overlayer.js', () => ({ Overlayer: { highlight: 'highlightFn' } }));
vi.mock('foliate-js/text-walker.js', () => ({ textWalker: vi.fn() }));

// The media clock only moves when a test moves it.
class FakeAudio {
  static last: FakeAudio;
  src = '';
  playbackRate = 1;
  preservesPitch = true;
  volume = 1;
  paused = true;
  currentTime = 0;
  #listeners = new Map<string, Set<() => void>>();
  constructor() {
    FakeAudio.last = this;
  }
  addEventListener(type: string, fn: () => void) {
    if (!this.#listeners.has(type)) this.#listeners.set(type, new Set());
    this.#listeners.get(type)!.add(fn);
  }
  removeEventListener(type: string, fn: () => void) {
    this.#listeners.get(type)?.delete(fn);
  }
  async play() {
    this.paused = false;
  }
  pause() {
    this.paused = true;
  }
}

const clip = (id: string, begin: number, end: number, audio: string) =>
  `<par><text src="x.xhtml#${id}"/><audio src="${audio}" clipBegin="${begin}s" clipEnd="${end}s"/></par>`;

type Section = { html: string; smil: string };
const toDoc = (html: string) =>
  new DOMParser().parseFromString(
    `<!DOCTYPE html><html lang="en"><body>${html}</body></html>`,
    'text/html',
  );

const makeView = (list: Section[], toc: string[] = []) =>
  ({
    book: {
      toc: toc.map((href, id) => ({ id, href, label: href })),
      splitTOCHref: (href: string) => [href],
      sections: list.map(({ html }, i) => {
        const doc = toDoc(html);
        return {
          id: `s${i}`,
          createDocument: vi.fn(async () => doc),
          mediaOverlay: { href: `${i}.smil`, id: `smil${i}` },
        };
      }),
      loadText: vi.fn(
        async (href: string) =>
          `<smil xmlns="http://www.w3.org/ns/SMIL"><body>${list[parseInt(href)]!.smil}</body></smil>`,
      ),
      loadBlob: vi.fn(async () => new Blob([new Uint8Array(4)])),
    },
    renderer: { getContents: () => [], primaryIndex: 0 },
    language: { isCJK: false, canonical: 'en' },
    getCFI: vi.fn().mockReturnValue('epubcfi(/6/2!/4/2)'),
    resolveCFI: vi.fn().mockReturnValue({ anchor: () => null }),
    tts: null,
  }) as unknown as FoliateView;

const TWO_CHAPTERS: Section[] = [
  {
    html: '<p id="a1">One.</p><p id="a2">Two.</p>',
    smil: clip('a1', 0, 3, 'a.mp3') + clip('a2', 3, 6, 'a.mp3'),
  },
  { html: '<p id="b1">Three.</p>', smil: clip('b1', 0, 5, 'b.mp3') },
];

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const until = (check: () => boolean) => vi.waitFor(() => expect(check()).toBe(true), 2000);

let controller: TTSController;
const marks: string[] = [];

const play = async (
  list: Section[],
  onSectionChange?: (index: number) => Promise<void>,
  toc?: string[],
) => {
  marks.length = 0;
  controller = new TTSController(null, makeView(list, toc), undefined, onSectionChange);
  controller.addEventListener('tts-speak-mark', (e) => {
    const { text } = (e as CustomEvent<{ text: string }>).detail;
    if (text && marks.at(-1) !== text) marks.push(text);
  });
  await controller.init();
  await controller.initViewTTS(0);
  await controller.start();
  await until(() => !!FakeAudio.last && !FakeAudio.last.paused);
};

beforeEach(() => {
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  FakeAudio.last = undefined as unknown as FakeAudio;
  vi.stubGlobal('Audio', FakeAudio);
  URL.createObjectURL = vi.fn(() => 'blob:audio') as unknown as typeof URL.createObjectURL;
  URL.revokeObjectURL = vi.fn();
});

afterEach(async () => {
  await controller?.shutdown();
});

describe('pausing', () => {
  test('a pause just as a paragraph ends can still be resumed with its highlight', async () => {
    await play(TWO_CHAPTERS);
    // The clock is past the clip's end but the 50 ms poll has not seen it yet.
    FakeAudio.last.currentTime = 3.02;
    await controller.pause();
    await wait(120);
    expect(FakeAudio.last.paused).toBe(true);

    // The player's Play button (handleTogglePlay).
    if (controller.state === 'paused') await controller.resume();
    else await controller.start();
    await wait(120);
    expect(controller.state).toBe('playing');
    expect(marks.at(-1)).toBe('Two.');
  });

  test('a pause while the next chapter opens stays a pause', async () => {
    let opened = () => {};
    const opening = new Promise<void>((resolve) => (opened = resolve));
    let entering = false;
    await play(TWO_CHAPTERS, async (index) => {
      if (index !== 1) return;
      entering = true;
      await opening;
    });
    FakeAudio.last.currentTime = 3.01;
    await until(() => marks.at(-1) === 'Two.');
    FakeAudio.last.currentTime = 6.01;
    await until(() => entering);

    await controller.pause();
    opened();
    await wait(150);
    expect(controller.state).toContain('paused');
    expect(FakeAudio.last.paused).toBe(true);
  });

  test('a session closed while the next chapter opens does not start speaking again', async () => {
    let opened = () => {};
    const opening = new Promise<void>((resolve) => (opened = resolve));
    let entering = false;
    await play(TWO_CHAPTERS, async (index) => {
      if (index !== 1) return;
      entering = true;
      await opening;
    });
    FakeAudio.last.currentTime = 3.01;
    await until(() => marks.at(-1) === 'Two.');
    FakeAudio.last.currentTime = 6.01;
    await until(() => entering);

    await controller.shutdown();
    const speak = vi.spyOn(controller.ttsMediaOverlayClient, 'speak');
    opened();
    await wait(150);
    expect(speak).not.toHaveBeenCalled();
    expect(controller.view.tts).toBeNull();
  });
});

describe('stop at the end of the chapter', () => {
  // HWFWM: a chapter is two XHTML files (its number, then its text) that share
  // one recording.
  const SPLIT: Section[] = [
    { html: '<h1 id="n">Chapter thirty-nine.</h1>', smil: clip('n', 0, 3, 'c39.mp3') },
    { html: '<p id="t">Text.</p>', smil: clip('t', 3, 9, 'c39.mp3') },
  ];

  test('stops between listed chapters that share one recording', async () => {
    await play(SPLIT, undefined, ['s0', 's1']);
    controller.stopAtChapterEnd = true;
    FakeAudio.last.currentTime = 3.01;
    await until(() => controller.state === 'forward-paused');
    expect(FakeAudio.last.paused).toBe(true);
  });

  test('does not stop after the chapter number', async () => {
    await play(SPLIT, undefined, ['s0']);
    controller.stopAtChapterEnd = true;
    FakeAudio.last.currentTime = 3.01;
    await wait(200);
    expect(marks.at(-1)).toBe('Text.');
    expect(controller.state).toBe('playing');
  });

  test('silences the recording at once', async () => {
    await play(TWO_CHAPTERS);
    controller.stopAtChapterEnd = true;
    FakeAudio.last.currentTime = 3.01;
    await until(() => marks.at(-1) === 'Two.');
    FakeAudio.last.currentTime = 6.01;
    await until(() => controller.state === 'forward-paused');
    expect(FakeAudio.last.paused).toBe(true);
  });
});

describe('a voice for this session only', () => {
  test('is used without being saved as the preferred one', async () => {
    controller = new TTSController(null, makeView(TWO_CHAPTERS));
    await controller.init();
    controller.ttsClient = controller.ttsEdgeClient;
    controller.useNarration = false;
    vi.mocked(TTSUtils.setPreferredVoice).mockClear();
    vi.mocked(TTSUtils.setPreferredClient).mockClear();

    await controller.setVoice('edge-tts', 'en', { remember: false });
    expect(controller.getSessionVoice(controller.ttsClient.name, 'en')).toBe('edge-tts');
    expect(TTSUtils.setPreferredVoice).not.toHaveBeenCalled();
    expect(TTSUtils.setPreferredClient).not.toHaveBeenCalled();

    await controller.setVoice('edge-tts', 'en');
    expect(controller.getSessionVoice(controller.ttsClient.name, 'en')).toBeNull();
    expect(TTSUtils.setPreferredVoice).toHaveBeenCalled();
  });
});

describe('opening another view while narration moves on', () => {
  test('the new view gets the section now being read', async () => {
    await play(TWO_CHAPTERS);
    const next = makeView(TWO_CHAPTERS);
    let release = () => {};
    const gate = new Promise<void>((resolve) => (release = resolve));
    const doc = toDoc(TWO_CHAPTERS[0]!.html);
    vi.mocked(next.book.sections![0]!.createDocument).mockImplementation(async () => {
      await gate;
      return doc;
    });
    const attaching = controller.attachView(next, { bookKey: 'hash-2' });
    await controller.forward();
    await controller.forward();
    release();
    await attaching;
    expect((next.tts as MediaOverlayTTS).doc.getElementById('b1')).not.toBeNull();
  });
});

describe('narration with no text of its own', () => {
  test('starting on the first page of a chapter includes the clip before its text', async () => {
    const list: Section[] = [
      {
        html: '<span id="x" data-readalong-extra="1"></span><p id="s1">One.</p><p id="s2">Two.</p>',
        smil: clip('x', 0, 30, 'a.mp3') + clip('s1', 30, 33, 'a.mp3') + clip('s2', 33, 36, 'a.mp3'),
      },
    ];
    await play(list);
    const doc = (controller.view.tts as MediaOverlayTTS).doc;
    const page = (from: string) => {
      const range = doc.createRange();
      range.setStart(doc.getElementById(from)!.firstChild!, 0);
      range.setEnd(doc.getElementById('s2')!.firstChild!, 4);
      return range;
    };
    const start = (from: string) =>
      (controller.view.tts as MediaOverlayTTS).from(controller.pageStartRange(page(from)));
    expect(start('s1')).toContain('<mark name="0"/>');
    expect(start('s2')).toContain('<mark name="2"/>');
  });

  test('seeking into an extra clip plays it instead of the sentence after it', async () => {
    const doc = toDoc(
      '<p id="s1">One.</p><span id="x" data-readalong-extra="1"></span><p id="s2">Two.</p>',
    );
    const smil =
      clip('s1', 0, 3, 'a.mp3') + clip('x', 3, 300, 'a.mp3') + clip('s2', 300, 303, 'a.mp3');
    const section = (await loadMediaOverlaySection(
      {
        sections: [{ mediaOverlay: { href: '0.smil', id: 'm' } }],
        loadText: async () => `<smil xmlns="http://www.w3.org/ns/SMIL"><body>${smil}</body></smil>`,
      } as never,
      0,
      doc,
      'en',
    ))!;
    const tts = new MediaOverlayTTS(doc, section, () => {});
    // What TTSController.seekToTime / seekToLyric pass: the clip's own range.
    expect(tts.from(section.pars[1]!.range)).toContain('<mark name="1"/>');
  });
});
