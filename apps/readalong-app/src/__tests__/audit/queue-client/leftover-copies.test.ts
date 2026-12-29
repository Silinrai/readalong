import { expect, test, vi } from 'vitest';

let finish = () => {};
vi.mock('@tauri-apps/plugin-http', () => ({ fetch: vi.fn() }));
vi.mock('@/utils/transfer', () => ({
  tauriUpload: () =>
    new Promise((resolve) => {
      finish = () => resolve('{}');
    }),
}));

import { pickedFile, removeLeftoverCopies } from '@/readalong/audiobookQueue/sendFile';
import type { AppService } from '@/types/system';

test('copies left by a closed app are removed, but never one being sent', async () => {
  const deleteDir = vi.fn(async () => {});
  const appService = {
    isMobileApp: true,
    createDir: async () => {},
    copyFile: async () => {},
    resolveFilePath: async (p: string) => p,
    deleteFile: async () => {},
    deleteDir,
  } as unknown as AppService;
  const sending = pickedFile({ path: 'content://a', name: 'a.m4b' }, appService)!.send('', {});
  await new Promise((r) => setTimeout(r));
  await removeLeftoverCopies(appService);
  expect(deleteDir).not.toHaveBeenCalled();
  finish();
  await sending;
  await removeLeftoverCopies(appService);
  expect(deleteDir).toHaveBeenCalledTimes(1);
});
