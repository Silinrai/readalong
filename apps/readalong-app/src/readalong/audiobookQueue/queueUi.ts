// Readalong: which audiobook-queue dialog is open, so the library menu and
// the select-mode bar can open them without passing props through the page.
import { create } from 'zustand';
import type { BookToSend } from './queueStore';
import type { QueueJob } from './types';

interface QueueUiState {
  queueOpen: boolean;
  generateBooks: BookToSend[] | null;
  /** A finished book to voice again in another voice. */
  revoiceJob: QueueJob | null;
  /** Combine Audiobook: a book and its bought audiobook, synced on the PC. */
  combineOpen: boolean;
  openQueue: () => void;
  closeQueue: () => void;
  openGenerate: (books: BookToSend[]) => void;
  closeGenerate: () => void;
  openRevoice: (job: QueueJob) => void;
  openCombine: () => void;
  closeCombine: () => void;
}

export const useQueueUi = create<QueueUiState>((set) => ({
  queueOpen: false,
  generateBooks: null,
  revoiceJob: null,
  combineOpen: false,
  openQueue: () => set({ queueOpen: true }),
  closeQueue: () => set({ queueOpen: false }),
  openGenerate: (books) => set({ generateBooks: books, revoiceJob: null }),
  closeGenerate: () => set({ generateBooks: null, revoiceJob: null }),
  openRevoice: (job) => set({ revoiceJob: job, generateBooks: null }),
  openCombine: () => set({ combineOpen: true }),
  closeCombine: () => set({ combineOpen: false }),
}));
