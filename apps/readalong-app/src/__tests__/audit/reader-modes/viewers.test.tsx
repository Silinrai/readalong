import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';

// The picture and table viewers on touch, with the real
// useKeyDownActions.
vi.mock('@/context/EnvContext', () => ({ useEnv: () => ({ appService: null }) }));
vi.mock('@/store/deviceStore', () => ({ useDeviceControlStore: () => ({}) }));
vi.mock('@/hooks/useTranslation', () => ({ useTranslation: () => (s: string) => s }));
vi.mock('@/app/reader/components/ZoomControls', () => ({
  __esModule: true,
  default: ({ onZoomIn }: { onZoomIn: () => void }) => (
    <button data-testid='zoom-in' onClick={onZoomIn} />
  ),
}));
vi.mock('@/app/reader/utils/imageRenderStyle', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/app/reader/utils/imageRenderStyle')>();
  return { ...actual, probeImageInk: vi.fn().mockResolvedValue(null) };
});

import ImageViewer from '@/app/reader/components/ImageViewer';
import TableViewer from '@/app/reader/components/TableViewer';

afterEach(cleanup);

const gridInsets = { top: 0, right: 0, bottom: 0, left: 0 };
const frame = () => act(() => new Promise<void>((r) => requestAnimationFrame(() => r())));
const pair = (gap: number) => [
  { identifier: 0, clientX: 200 - gap / 2, clientY: 200 },
  { identifier: 1, clientX: 200 + gap / 2, clientY: 200 },
];
const scaleOf = (el: Element) =>
  Number(/scale\(([\d.]+)\)/.exec((el as HTMLElement).style.transform)?.[1]);

const pinch = async (el: Element, gaps: number[]) => {
  fireEvent.touchStart(el, { touches: pair(gaps[0]!) });
  for (const gap of gaps.slice(1)) {
    fireEvent.touchMove(el, { touches: pair(gap) });
    await frame();
  }
  fireEvent.touchEnd(el, { touches: [] });
};

const imageOf = (container: HTMLElement) =>
  [...container.querySelectorAll<HTMLElement>('*')].find((e) =>
    e.style.transform.includes('scale'),
  )!;

describe('ImageViewer pinch', () => {
  it('fingers 10% closer shrink the picture by about 10%, not to the minimum', async () => {
    const { container } = render(
      <ImageViewer src='blob:a' onClose={vi.fn()} gridInsets={gridInsets} />,
    );
    const img = container.querySelector('img')!;
    await pinch(img, [200, 196, 192, 188, 184, 180, 180, 180, 180]);
    expect(scaleOf(imageOf(container))).toBeCloseTo(0.9, 1);
  });

  it('the next picture opens unzoomed', async () => {
    const { container, rerender } = render(
      <ImageViewer src='blob:a' onClose={vi.fn()} gridInsets={gridInsets} />,
    );
    await pinch(container.querySelector('img')!, [100, 200]);
    expect(scaleOf(imageOf(container))).toBeCloseTo(2, 1);
    rerender(<ImageViewer src='blob:b' onClose={vi.fn()} gridInsets={gridInsets} />);
    await frame();
    expect(scaleOf(imageOf(container))).toBe(1);
  });
});

describe('TableViewer', () => {
  it('a zoomed table follows a finger', async () => {
    const { container } = render(
      <TableViewer
        html='<table><tr><td>x</td></tr></table>'
        isDarkMode={false}
        onClose={vi.fn()}
        gridInsets={gridInsets}
      />,
    );
    for (let i = 0; i < 10; i++) fireEvent.click(screen.getByTestId('zoom-in'));
    const content = container.querySelector<HTMLElement>('.table-viewer-content')!;
    expect(scaleOf(content)).toBeCloseTo(2, 1);
    // Nothing to scroll in this table (jsdom would take any value).
    for (const key of ['scrollLeft', 'scrollTop']) {
      Object.defineProperty(content, key, { get: () => 0, set: () => {} });
    }
    fireEvent.touchStart(content, { touches: [{ identifier: 0, clientX: 100, clientY: 100 }] });
    fireEvent.touchMove(content, { touches: [{ identifier: 0, clientX: 40, clientY: 60 }] });
    await frame();
    fireEvent.touchEnd(content, { touches: [] });
    // 60 and 40 px on screen, at 2x.
    expect(content.style.transform).toMatch(/translate\(-(30|29\.9+)\d*px, -(20|19\.9+)\d*px\)/);
  });

  it('zooms with a pinch', async () => {
    const { container } = render(
      <TableViewer
        html='<table><tr><td>x</td></tr></table>'
        isDarkMode={false}
        onClose={vi.fn()}
        gridInsets={gridInsets}
      />,
    );
    const content = container.querySelector<HTMLElement>('.table-viewer-content')!;
    await pinch(content, [100, 150, 200]);
    expect(scaleOf(content)).toBeCloseTo(2, 1);
  });

  it('Escape closes it', () => {
    const onClose = vi.fn();
    render(
      <TableViewer
        html='<table><tr><td>x</td></tr></table>'
        isDarkMode={false}
        onClose={onClose}
        gridInsets={gridInsets}
      />,
    );
    const viewer = screen.getByRole('button', { name: 'Table viewer' });
    expect(document.activeElement).toBe(viewer);
    fireEvent.keyDown(viewer, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
