// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';

vi.mock('@/context/EnvContext', () => ({
  useEnv: () => ({ appService: { isMobile: true }, envConfig: {} }),
}));
vi.mock('@/hooks/useTranslation', () => ({ useTranslation: () => (s: string) => s }));
vi.mock('@/app/reader/hooks/useSpatialNavigation', () => ({ useSpatialNavigation: () => {} }));
vi.mock('@/app/reader/components/footerbar/DesktopFooterBar', () => ({ default: () => null }));
vi.mock('@/app/reader/components/footerbar/NavigationPanel', () => ({
  NavigationPanel: () => null,
}));
vi.mock('@/app/reader/components/footerbar/ColorPanel', () => ({ ColorPanel: () => null }));
vi.mock('@/readalong/visual/VisualOptionsSheet', () => ({ VisualOptionsSheet: () => null }));
vi.mock('@/app/reader/components/tts/TTSControl', () => ({ default: () => null }));
vi.mock('@/app/reader/components/rsvp', () => ({ RSVPControl: () => null }));

import FooterBar from '@/app/reader/components/footerbar/FooterBar';
import { ReadalongBottomBar } from '@/readalong/bottombar/ReadalongBottomBar';
import { useReaderStore } from '@/store/readerStore';
import { useSidebarStore } from '@/store/sidebarStore';

const insets = { top: 0, right: 0, bottom: 0, left: 0 };
const SECOND = 'second-2';

afterEach(cleanup);

// Two books open: the second book's bar opens its own contents.
test('Table of Contents opens for the book whose bar was tapped', () => {
  useSidebarStore.setState({ sideBarBookKey: 'first-1', isSideBarVisible: false });
  useReaderStore.setState({
    hoveredBookKey: SECOND,
    viewStates: { [SECOND]: { viewSettings: {} } } as never,
  });
  render(
    <FooterBar bookKey={SECOND} bookFormat='EPUB' isHoveredAnim={false} gridInsets={insets} />,
  );
  act(() => screen.getByLabelText('Table of Contents').click());
  expect(useSidebarStore.getState().isSideBarVisible).toBe(true);
  expect(useSidebarStore.getState().sideBarBookKey).toBe(SECOND);
});

// The jump is debounced and the page still has to load.
test('the slider stays where it was let go until the book gets there', () => {
  const props = {
    bookKey: SECOND,
    actionTab: '',
    gridInsets: insets,
    progressValid: true,
    navigationHandlers: { onProgressChange: vi.fn() } as never,
    onSetActionTab: vi.fn(),
  };
  render(<ReadalongBottomBar {...props} progressFraction={0.1} />);
  const slider = screen.getByLabelText('Reading Progress') as HTMLInputElement;
  fireEvent.change(slider, { target: { value: '80' } });
  fireEvent.pointerUp(slider);
  expect(slider.value).toBe('80');
});

test('the slider follows the book once it got there', () => {
  const props = {
    bookKey: SECOND,
    actionTab: '',
    gridInsets: insets,
    progressValid: true,
    navigationHandlers: { onProgressChange: vi.fn() } as never,
    onSetActionTab: vi.fn(),
  };
  const { rerender } = render(<ReadalongBottomBar {...props} progressFraction={0.1} />);
  const slider = screen.getByLabelText('Reading Progress') as HTMLInputElement;
  fireEvent.change(slider, { target: { value: '80' } });
  fireEvent.pointerCancel(slider);
  rerender(<ReadalongBottomBar {...props} progressFraction={0.79} />);
  expect(slider.value).toBe('79');
});

// The footer is already mirrored (dir=rtl), so its handlers must not swap too.
test('Previous Section goes to the previous one in a right-to-left book', () => {
  useReaderStore.setState({ viewStates: { [SECOND]: { viewSettings: { rtl: true } } } as never });
  const onPrevSection = vi.fn();
  const onNextSection = vi.fn();
  render(
    <ReadalongBottomBar
      bookKey={SECOND}
      actionTab=''
      gridInsets={insets}
      progressValid
      progressFraction={0.1}
      navigationHandlers={{ onPrevSection, onNextSection } as never}
      onSetActionTab={vi.fn()}
    />,
  );
  screen.getByLabelText('Previous Section').click();
  expect(onPrevSection).toHaveBeenCalledTimes(1);
  expect(onNextSection).not.toHaveBeenCalled();
});
