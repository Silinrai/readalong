import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

vi.mock('@/context/EnvContext', () => ({ useEnv: () => ({ envConfig: {} }) }));
vi.mock('@/store/settingsStore', () => ({ useSettingsStore: () => ({ settings: {} }) }));
vi.mock('@/helpers/settings', () => ({ saveSysSettings: vi.fn() }));

import useSidebar from '@/app/reader/hooks/useSidebar';
import { useSidebarStore } from '@/store/sidebarStore';

const originalWidth = window.innerWidth;
const resizeTo = (width: number) =>
  act(() => {
    window.innerWidth = width;
    window.dispatchEvent(new Event('resize'));
  });
const state = () => {
  const { isSideBarPinned, isSideBarVisible } = useSidebarStore.getState();
  return { pinned: isSideBarPinned, visible: isSideBarVisible };
};

beforeEach(() => {
  window.innerWidth = 840;
});
afterEach(() => {
  cleanup();
  window.innerWidth = originalWidth;
});

it('folding unpins and closes a pinned sidebar; unfolding brings it back', () => {
  renderHook(() => useSidebar('300px', true));
  expect(state()).toEqual({ pinned: true, visible: true });
  resizeTo(400);
  expect(state()).toEqual({ pinned: false, visible: false });
  resizeTo(840);
  expect(state()).toEqual({ pinned: true, visible: true });
});

it('a book opened folded pins the sidebar once unfolded', () => {
  window.innerWidth = 400;
  renderHook(() => useSidebar('300px', true));
  expect(state()).toEqual({ pinned: false, visible: false });
  resizeTo(840);
  expect(state()).toEqual({ pinned: true, visible: true });
});

it('leaves an unpinned sidebar alone', () => {
  renderHook(() => useSidebar('300px', false));
  act(() => useSidebarStore.getState().setSideBarVisible(true));
  resizeTo(400);
  expect(state()).toEqual({ pinned: false, visible: true });
  resizeTo(840);
  expect(state()).toEqual({ pinned: false, visible: true });
});
