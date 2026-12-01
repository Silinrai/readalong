// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { existsSync, readdirSync, readFileSync } from 'fs';
import { resolve } from 'path';

/**
 * Narration is not "media" on Android: with a media session, button receiver or
 * browser service, a car or headset starting up resumes the book. It is a plain
 * foreground service whose notification buttons control the narration.
 */
const read = (path: string) => readFileSync(resolve(process.cwd(), path), 'utf-8');
const plugin = 'src-tauri/plugins/tauri-plugin-native-tts/android';
const manifest = read('src-tauri/gen/android/app/src/main/AndroidManifest.xml');
const sources = readdirSync(resolve(process.cwd(), `${plugin}/src/main/java`))
  .map((name) => read(`${plugin}/src/main/java/${name}`))
  .join('\n');

describe('narration on Android is not a media app', () => {
  it('declares nothing that lets a car or headset start it', () => {
    expect(manifest).not.toContain('MediaButtonReceiver');
    expect(manifest).not.toContain('android.intent.action.MEDIA_BUTTON');
    expect(manifest).not.toContain('android.media.browse.MediaBrowserService');
    expect(manifest).not.toContain('automotive_app_desc');
    expect(
      existsSync(
        resolve(
          process.cwd(),
          'src-tauri/gen/android/app/src/main/res/xml/automotive_app_desc.xml',
        ),
      ),
    ).toBe(false);
  });

  it('creates no media session', () => {
    expect(sources).not.toMatch(/MediaSession(Compat)?\b\s*[.(]/);
    expect(sources).not.toContain('MediaBrowserServiceCompat');
    expect(sources).not.toContain('MediaStyle');
  });

  it('keeps the narration service private', () => {
    const service = manifest
      .split('<service')
      .find((block) => block.includes('dev.readalong.native_tts.NarrationService'));
    expect(service).toBeDefined();
    expect(service).toContain('android:exported="false"');
  });

  it('offers back, pause or play, and stop on the notification', () => {
    const service = read(`${plugin}/src/main/java/NarrationService.kt`);
    for (const event of [
      'media-session-play',
      'media-session-pause',
      'media-session-previous',
      'media-session-stop',
    ]) {
      expect(service).toContain(`"${event}"`);
    }
    // Swiping the notification away stops the narration too.
    expect(service).toContain('setDeleteIntent(action(ACTION_STOP))');
  });
});
