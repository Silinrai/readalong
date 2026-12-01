import { Book } from '@/types/book';
import { formatAuthors, formatTitle } from './book';
import { getTextDirection } from './quoteCard';

// Cover art keeps its color across themes and metadata edits. Keep this palette
// and mapping stable so a synced book has the same cover on every device.
const FALLBACK_COVER_COLORS = [
  '#8d642e',
  '#77566e',
  '#a15543',
  '#386456',
  '#486780',
  '#356c70',
  '#935c6b',
  '#4d557b',
];
export const getFallbackCoverColor = (bookHash: string) => {
  let hash = 2166136261;
  for (let i = 0; i < bookHash.length; i++) {
    hash = Math.imul(hash ^ bookHash.charCodeAt(i), 16777619);
  }
  return FALLBACK_COVER_COLORS[(hash >>> 0) % FALLBACK_COVER_COLORS.length]!;
};

/**
 * Break text into at most `maxLines` lines no wider than `maxWidth`, at spaces
 * where it can and between characters where it must (CJK titles have no
 * spaces). Text that doesn't fit ends in an ellipsis.
 */
export const wrapCoverText = (
  text: string,
  maxWidth: number,
  maxLines: number,
  measure: (s: string) => number,
): string[] => {
  const lines: string[] = [];
  let line = '';
  for (const ch of Array.from(text.trim().replace(/\s+/g, ' '))) {
    if (!line || measure(line + ch) <= maxWidth) {
      line += ch;
      continue;
    }
    const space = line.lastIndexOf(' ');
    if (ch !== ' ' && space > 0) {
      lines.push(line.slice(0, space));
      line = line.slice(space + 1) + ch;
    } else {
      lines.push(line.trimEnd());
      line = ch === ' ' ? '' : ch;
    }
  }
  if (line) lines.push(line);
  if (lines.length <= maxLines) return lines;

  let last = lines[maxLines - 1]!;
  while (last && measure(`${last}…`) > maxWidth) last = Array.from(last).slice(0, -1).join('');
  return [...lines.slice(0, maxLines - 1), `${last.trimEnd()}…`];
};

const COVER_WIDTH = 1200;
const COVER_HEIGHT = 1600;

/**
 * Draw the library's placeholder cover (title and author on the book's color)
 * as a PNG, for books whose file has no cover image.
 */
export const renderFallbackCover = async (book: Book): Promise<ArrayBuffer> => {
  const canvas = document.createElement('canvas');
  canvas.width = COVER_WIDTH;
  canvas.height = COVER_HEIGHT;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D is not available');

  const foreground = '#fff8e7';
  const pad = COVER_WIDTH * 0.1;
  const left = COVER_WIDTH * 0.14;
  const textWidth = COVER_WIDTH - left - pad;
  const centerX = left + textWidth / 2;

  ctx.fillStyle = getFallbackCoverColor(book.hash);
  ctx.fillRect(0, 0, COVER_WIDTH, COVER_HEIGHT);
  ctx.fillStyle = foreground;
  ctx.globalAlpha = 0.35;
  ctx.fillRect(COVER_WIDTH * 0.04, 0, 3, COVER_HEIGHT);
  ctx.globalAlpha = 1;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  let bottom = COVER_HEIGHT - pad;
  const author = formatAuthors(book.author || book.metadata?.author || '');
  if (author) {
    const size = 52;
    const lineHeight = size * 1.35;
    ctx.font = `500 ${size}px serif`;
    // Like the library's dir='auto': each block takes its own first strong letter.
    ctx.direction = getTextDirection(author);
    const lines = wrapCoverText(author, textWidth, 2, (s) => ctx.measureText(s).width);
    lines.forEach((text, i) => {
      ctx.fillText(text, centerX, bottom - (lines.length - i - 0.5) * lineHeight);
    });
    bottom -= lines.length * lineHeight + 32;
    ctx.globalAlpha = 0.55;
    ctx.fillRect(centerX - 36, bottom - 2, 72, 2);
    ctx.globalAlpha = 1;
    bottom -= 48;
  }

  const size = 96;
  const lineHeight = size * 1.25;
  ctx.font = `500 ${size}px serif`;
  const title = formatTitle(book.title);
  ctx.direction = getTextDirection(title);
  const lines = wrapCoverText(title, textWidth, 4, (s) => ctx.measureText(s).width);
  const top = pad + (bottom - pad - lines.length * lineHeight) / 2;
  lines.forEach((text, i) => {
    ctx.fillText(text, centerX, top + (i + 0.5) * lineHeight);
  });

  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
  if (!blob) throw new Error('Failed to encode the fallback cover');
  return blob.arrayBuffer();
};

/**
 * True when the URL is fetchable by external services (Readwise, markdown
 * readers), i.e. not a local dev server or the Tauri asset protocol.
 */
export const isPublicImageUrl = (url?: string | null): url is string =>
  !!url && /^https?:\/\/(?!localhost|127\.|asset\.localhost)/.test(url);

/** The book's cover as a public web URL, when its metadata has one. */
export const getPublicCoverUrl = async (book: Book): Promise<string | undefined> =>
  isPublicImageUrl(book.coverImageUrl) ? book.coverImageUrl : undefined;
