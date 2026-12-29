import { expect, it, vi } from 'vitest';
import { hasMediaOverlays } from '@/services/tts/mediaOverlay';
import { tryNativeParseEpub } from '@/utils/tauriEpubBridge';

const opf = `<?xml version="1.0"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="id">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:identifier id="id">x</dc:identifier><dc:title>Narrated</dc:title><dc:language>en</dc:language>
  </metadata>
  <manifest>
    <item id="c1" href="c1.xhtml" media-type="application/xhtml+xml" media-overlay="s1"/>
    <item id="s1" href="c1.smil" media-type="application/smil+xml"/>
  </manifest>
  <spine><itemref idref="c1"/></spine>
</package>`;

vi.mock('@tauri-apps/api/core', () => ({
  invoke: vi.fn(async () => ({
    partialMd5: 'narrated',
    opfPath: 'OEBPS/content.opf',
    opfBytes: new TextEncoder().encode(opf),
    sizes: { 'OEBPS/c1.xhtml': 100 },
  })),
}));
vi.mock('@/services/environment', async (original) => ({
  ...(await original<typeof import('@/services/environment')>()),
  isTauriAppPlatform: () => true,
}));

// `importBook` sets the "Includes narration" flag from this parsed book.
it('recognises a narrated EPUB on the native import path', async () => {
  const parsed = await tryNativeParseEpub('/data/cache/readalong-queue/1.epub');
  expect(parsed?.partialMd5).toBe('narrated');
  expect(hasMediaOverlays(parsed!.bookDoc)).toBe(true);
});
