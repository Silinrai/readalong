// Two Combine Audiobook uploads at once share one Android foreground service.
// The first to finish must not stop it while the second is still sending.
import { expect, test, vi } from 'vitest';

const invoke = vi.hoisted(() => vi.fn(async (..._args: unknown[]) => undefined));
vi.mock('@tauri-apps/api/core', () => ({ invoke }));
vi.mock('@/services/sync/providers/gdrive/buildGoogleDriveProvider', () => ({
  isAndroidApp: () => true,
}));

import { createUploadNotifier } from '@/readalong/audiobookQueue/uploadNotification';

const active = () =>
  invoke.mock.calls.map(([, args]) => (args as { payload: { active: boolean } }).payload.active);

test('finishing one upload keeps the service for the other', async () => {
  const first = createUploadNotifier();
  const second = createUploadNotifier();
  first.update({ title: 'A', text: 'Sending', percent: 1 });
  second.update({ title: 'B', text: 'Sending', percent: 1 });
  await first.hide();
  expect(active()).not.toContain(false);
  await second.hide();
  expect(active().at(-1)).toBe(false);
});
