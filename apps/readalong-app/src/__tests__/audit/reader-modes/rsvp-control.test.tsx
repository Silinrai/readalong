// @vitest-environment happy-dom
'use client';

import { render, act, cleanup } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import RSVPControl from '@/app/reader/components/rsvp/RSVPControl';
import { MEDIA_OVERLAY_CLIENT_NAME } from '@/services/tts/mediaOverlay';
import { eventDispatcher } from '@/utils/event';

// ---------- Shared mutable test state ----------
// These are captured by closure in the mock factories below.
// Each beforeEach resets them.

let primaryIndex = 4;
const viewRelocateListeners: EventListener[] = [];
const loadedSections: number[] = [];
const pause = vi.fn();
let shownRate = 0;
let session: unknown = null;
const stop = vi.fn();
let hasSavedPosition = false;
const controllerEventListeners = new Map<string, EventListener[]>();
let capturedOnRequestNextPage: (() => Promise<void>) | null = null;

// ---------- Mocks ----------

vi.mock('@/app/reader/components/rsvp/RSVPOverlay', () => ({
  default: vi.fn((props: { onRequestNextPage: () => Promise<void>; ttsRate: number }) => {
    capturedOnRequestNextPage = props.onRequestNextPage;
    shownRate = props.ttsRate;
    return null;
  }),
}));

vi.mock('@/app/reader/components/rsvp/RSVPStartDialog', () => ({
  default: () => <div data-testid='start-dialog' />,
}));

vi.mock('@/hooks/useTranslation', () => ({
  useTranslation: () => (s: string) => s,
}));

vi.mock('@/context/EnvContext', () => ({
  useEnv: () => ({ envConfig: {}, appService: { isAndroidApp: true } }),
}));

vi.mock('@/store/readerStore', () => {
  const state = {
    getView: () => mockView,
    getProgress: () => ({
      location: 'epubcfi(/6/8!/4/1:0)',
      sectionHref: `ch${primaryIndex}.xhtml`,
    }),
    getViewSettings: () => ({ defaultFont: 'Serif', ttsRate: 1.3, ttsNarrationRate: 0.9 }),
    getViewState: () => null,
  };
  return {
    useReaderStore: <R,>(selector?: (s: typeof state) => R) => (selector ? selector(state) : state),
  };
});

vi.mock('@/store/bookDataStore', () => {
  const state = {
    getBookData: () => ({ book: { format: 'EPUB' }, bookDoc: { toc: [] } }),
    getConfig: () => null,
    setConfig: vi.fn(),
    saveConfig: vi.fn(),
  };
  return {
    useBookDataStore: <R,>(selector?: (s: typeof state) => R) =>
      selector ? selector(state) : state,
  };
});

vi.mock('@/services/tts/TTSSessionManager', () => ({
  ttsSessionManager: { getSessionByHash: () => session },
}));

vi.mock('@/store/deviceStore', () => ({
  useDeviceControlStore: {
    getState: () => ({ acquireBackKeyInterception: vi.fn(), releaseBackKeyInterception: vi.fn() }),
  },
}));

vi.mock('@/store/settingsStore', () => ({
  useSettingsStore: () => ({ settings: {} }),
}));

vi.mock('@/store/themeStore', () => ({
  useThemeStore: () => ({ themeCode: { primary: '#000' } }),
}));

// RSVPController mock: fires rsvp-start-choice immediately from requestStart(),
// and tracks loadNextPageContent calls via the shared loadedSections array.
// Must use a regular function (not arrow function) so it can be called with `new`.
vi.mock('@/services/rsvp', () => ({
  // eslint-disable-next-line prefer-arrow-callback
  RSVPController: vi.fn(function RSVPControllerMock() {
    return {
      seedPosition: vi.fn(),
      setCurrentCfi: vi.fn(),
      requestStart: vi.fn(() => {
        const event = new CustomEvent('rsvp-start-choice', {
          detail: { hasSavedPosition, hasSelection: false },
        });
        (controllerEventListeners.get('rsvp-start-choice') ?? []).forEach((h) => h(event));
      }),
      startFromCurrentPosition: vi.fn(),
      stop,
      pause,
      loadNextPageContent: vi.fn(() => {
        loadedSections.push(primaryIndex);
      }),
      // Slice 5 (#3235) TTS-sync surface used by RSVPControl's subscription.
      setExternallyDriven: vi.fn(),
      stopEstimator: vi.fn(),
      syncToCfi: vi.fn(() => false),
      driveEstimatedFromCfi: vi.fn(() => false),
      getStoredPosition: vi.fn(() => null),
      get currentState() {
        return { active: true };
      },
      addEventListener: vi.fn((type: string, listener: EventListener) => {
        if (!controllerEventListeners.has(type)) controllerEventListeners.set(type, []);
        controllerEventListeners.get(type)!.push(listener);
      }),
      removeEventListener: vi.fn((type: string, listener: EventListener) => {
        const arr = controllerEventListeners.get(type) ?? [];
        controllerEventListeners.set(
          type,
          arr.filter((l) => l !== listener),
        );
      }),
    };
  }),
  buildRsvpExitConfigUpdate: vi.fn(() => ({})),
}));

// ---------- Mock FoliateView ----------
const mockView = {
  renderer: {
    get primaryIndex() {
      return primaryIndex;
    },
    get atEnd() {
      return false;
    },
    // renderer.goTo is called directly with the exact target section index,
    // bypassing the reverted primaryIndex that nextSection() would use.
    goTo: vi.fn(async ({ index }: { index: number }) => {
      if (index > 5) return; // the paginator ignores a section that isn't there
      const prevIdx = primaryIndex;

      // #goTo sets #primaryIndex = index before the navigation relocate fires
      primaryIndex = index;

      const navEvent = new CustomEvent('relocate', {
        detail: {
          section: { current: index },
          tocItem: { href: `ch${index}.xhtml` },
        },
      });
      [...viewRelocateListeners].forEach((l) => l(navEvent));

      // After navigation, a scroll event fires and #detectPrimaryView()
      // reverts #primaryIndex to the old section (same revert behaviour
      // as before, but now we navigated to the correct section in the first place)
      primaryIndex = prevIdx;
    }),
    getContents: vi.fn(() => []),
  },
  addEventListener: vi.fn((type: string, listener: EventListener) => {
    if (type === 'relocate') viewRelocateListeners.push(listener);
  }),
  removeEventListener: vi.fn((type: string, listener: EventListener) => {
    if (type === 'relocate') {
      const idx = viewRelocateListeners.indexOf(listener);
      if (idx >= 0) viewRelocateListeners.splice(idx, 1);
    }
  }),
  book: { format: 'EPUB', sections: Array.from({ length: 6 }, () => ({})) },
  getCFI: vi.fn(() => null),
  addAnnotation: vi.fn(),
  resolveCFI: vi.fn(),
};

const start = async () => {
  render(<RSVPControl bookKey='test-book' gridInsets={{ top: 0, bottom: 0, left: 0, right: 0 }} />);
  await act(async () => {
    eventDispatcher.dispatch('rsvp-start', { bookKey: 'test-book' });
    await new Promise<void>((r) => setTimeout(r, 20));
  });
};

beforeEach(() => {
  primaryIndex = 5; // the last of 6 sections
  hasSavedPosition = false;
  session = null;
  loadedSections.length = 0;
  viewRelocateListeners.length = 0;
  controllerEventListeners.clear();
  capturedOnRequestNextPage = null;
  pause.mockClear();
  stop.mockClear();
});
afterEach(cleanup);

// The words run ahead of the page, so the page behind the last chapter's end
// need not be the book's last page.
test('Speed Reading pauses at the end of the last chapter', async () => {
  await start();
  await act(async () => {
    await capturedOnRequestNextPage!();
  });
  expect(loadedSections).toEqual([]);
  expect(pause).toHaveBeenCalled();
});

describe('the Android Back key', () => {
  const back = () => {
    let consumed: unknown;
    act(() => {
      consumed = eventDispatcher.dispatchSync('native-key-down', { keyName: 'Back' });
    });
    return consumed;
  };

  test('leaves Speed Reading, then goes back to the reader', async () => {
    await start();
    expect(back()).toBe(true);
    expect(stop).toHaveBeenCalledTimes(1);
    expect(back()).toBe(false);
  });

  test('closes the start dialog', async () => {
    hasSavedPosition = true;
    await start();
    expect(document.querySelector('[data-testid="start-dialog"]')).not.toBeNull();
    expect(back()).toBe(true);
    expect(document.querySelector('[data-testid="start-dialog"]')).toBeNull();
  });
});

test('Audio Pace shows the speed of whichever voice is reading', async () => {
  await start();
  expect(shownRate).toBe(1.3);
  cleanup();
  session = { controller: { kind: 'tts', ttsClient: { name: MEDIA_OVERLAY_CLIENT_NAME } } };
  await start();
  expect(shownRate).toBe(0.9);
});
