// @vitest-environment happy-dom
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import CoverSearchDialog from '@/components/metadata/CoverSearchDialog';
import { useSettingsStore } from '@/store/settingsStore';
import type { SystemSettings } from '@/types/settings';

const { openBrowser, saveSettings, appService, openExternalUrl } = vi.hoisted(() => ({
  openBrowser: vi.fn(),
  saveSettings: vi.fn(),
  appService: { appPlatform: 'tauri' },
  openExternalUrl: vi.fn(),
}));
vi.mock('@/hooks/useTranslation', () => ({
  useTranslation: () => (text: string, options?: { name: string }) =>
    text.replace('{{name}}', options?.name ?? ''),
}));
vi.mock('@/context/EnvContext', () => ({
  useEnv: () => ({ envConfig: {}, appService }),
}));
vi.mock('@/components/Dialog', () => ({
  default: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));
vi.mock('@/services/webBrowser/webBrowser', () => ({ openWebBrowser: openBrowser }));
vi.mock('@/services/webBrowser/webBrowserOptions', () => ({
  getWebBrowserOptions: () => ({ labels: {} }),
}));
vi.mock('@/services/environment', () => ({}));
vi.mock('@/utils/settingsSync', () => ({ broadcastGlobalSettings: vi.fn() }));
vi.mock('@/utils/open', () => ({ openExternalUrl }));

beforeEach(() => {
  vi.clearAllMocks();
  // The browser window stays open for a while, as in the app.
  openBrowser.mockImplementation(() => new Promise((resolve) => setTimeout(resolve, 20, {})));
  appService.appPlatform = 'tauri';
  saveSettings.mockResolvedValue(undefined);
  useSettingsStore.setState({ settings: {} as SystemSettings, saveSettings });
});
afterEach(cleanup);

const show = () =>
  render(<CoverSearchDialog title='雪 & Sea' author='An Author' onClose={vi.fn()} />);

describe('cover search dialog', () => {
  it('offers search engines without a pasted image URL action', () => {
    show();
    expect(screen.queryByRole('textbox', { name: 'Image URL' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Use Image' })).toBeNull();
  });

  it('opens web searches externally without invoking a native browser', () => {
    appService.appPlatform = 'web';
    show();
    fireEvent.click(screen.getByRole('button', { name: 'Bing' }));
    expect(openExternalUrl).toHaveBeenCalledOnce();
    expect(openBrowser).not.toHaveBeenCalled();
  });

  it('rejects templates without a query placeholder before saving', () => {
    show();
    fireEvent.click(screen.getByRole('button', { name: 'Add Search Engine' }));
    fireEvent.change(screen.getByRole('textbox', { name: 'Name' }), {
      target: { value: 'Images' },
    });
    fireEvent.change(screen.getByRole('textbox', { name: 'URL Template' }), {
      target: { value: 'https://example.com/' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(screen.getByRole('alert').textContent).toContain('%WORD%');
    expect(saveSettings).not.toHaveBeenCalled();
  });
});
