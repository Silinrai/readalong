// Readalong: the "Sending to your PC" notification on Android. Showing it
// starts a foreground service, which is what keeps a Combine Audiobook upload
// going once the app is put away: without it Android froze the app within a
// minute and the upload stalled. Elsewhere this does nothing.
import { invoke } from '@tauri-apps/api/core';
import { isAndroidApp } from '@/services/sync/providers/gdrive/buildGoogleDriveProvider';

export interface UploadNotice {
  title: string;
  text: string;
  /** 0-100, or -1 while it can't tell. */
  percent: number;
}

const send = async (payload: { active: boolean } & Partial<UploadNotice>) => {
  if (!isAndroidApp()) return;
  try {
    await invoke('plugin:native-tts|set_upload_notification', { payload });
  } catch (e) {
    // The upload goes on in the foreground either way.
    console.warn('[readalong-queue] upload notification', e);
  }
};

// Uploads showing it now: they share one service, which the last one stops.
const showing = new Set<object>();

/** Shows the notification now, then passes on changes at most once a second
 *  (and only when the words or the whole percent change). */
export const createUploadNotifier = (
  post: (payload: { active: boolean } & Partial<UploadNotice>) => Promise<void> = send,
  now: () => number = Date.now,
) => {
  let last: UploadNotice | null = null;
  let lastAt = 0;
  let pending: UploadNotice | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let done = false;
  const upload = {};

  const flush = () => {
    timer = null;
    if (done || !pending) return;
    last = pending;
    pending = null;
    lastAt = now();
    showing.add(upload);
    void post({ active: true, ...last });
  };

  return {
    update(notice: UploadNotice) {
      if (done) return;
      if (last && last.text === notice.text && last.percent === notice.percent) return;
      pending = notice;
      const wait = 1000 - (now() - lastAt);
      if (wait <= 0 || !last) flush();
      else timer ??= setTimeout(flush, wait);
    },
    async hide() {
      done = true;
      if (timer) clearTimeout(timer);
      timer = null;
      showing.delete(upload);
      if (showing.size === 0) await post({ active: false });
    },
  };
};
