// @vitest-environment happy-dom
import { describe, test, expect, beforeEach } from 'vitest';
import { useNotebookStore } from '@/store/notebookStore';

beforeEach(() => {
  useNotebookStore.setState({
    notebookWidth: '',
    isNotebookVisible: false,
    isNotebookPinned: false,
    notebookActiveTab: 'notes',
  });
});

describe('notebookStore', () => {
  // ── Visibility ─────────────────────────────────────────────────
  describe('toggleNotebook', () => {
    test('toggles visibility from false to true', () => {
      useNotebookStore.getState().toggleNotebook();
      expect(useNotebookStore.getState().isNotebookVisible).toBe(true);
    });

    test('toggles visibility from true to false', () => {
      useNotebookStore.getState().setNotebookVisible(true);
      useNotebookStore.getState().toggleNotebook();
      expect(useNotebookStore.getState().isNotebookVisible).toBe(false);
    });
  });

  describe('setNotebookVisible', () => {
    test('sets visibility to true', () => {
      useNotebookStore.getState().setNotebookVisible(true);
      expect(useNotebookStore.getState().isNotebookVisible).toBe(true);
    });

    test('sets visibility to false', () => {
      useNotebookStore.getState().setNotebookVisible(true);
      useNotebookStore.getState().setNotebookVisible(false);
      expect(useNotebookStore.getState().isNotebookVisible).toBe(false);
    });
  });

  describe('getIsNotebookVisible', () => {
    test('returns current visibility', () => {
      expect(useNotebookStore.getState().getIsNotebookVisible()).toBe(false);
      useNotebookStore.getState().setNotebookVisible(true);
      expect(useNotebookStore.getState().getIsNotebookVisible()).toBe(true);
    });
  });

  // ── Pin ────────────────────────────────────────────────────────
  describe('toggleNotebookPin', () => {
    test('toggles pin from false to true', () => {
      useNotebookStore.getState().toggleNotebookPin();
      expect(useNotebookStore.getState().isNotebookPinned).toBe(true);
    });

    test('toggles pin from true to false', () => {
      useNotebookStore.getState().setNotebookPin(true);
      useNotebookStore.getState().toggleNotebookPin();
      expect(useNotebookStore.getState().isNotebookPinned).toBe(false);
    });
  });

  describe('setNotebookPin', () => {
    test('sets pinned to true', () => {
      useNotebookStore.getState().setNotebookPin(true);
      expect(useNotebookStore.getState().isNotebookPinned).toBe(true);
    });

    test('sets pinned to false', () => {
      useNotebookStore.getState().setNotebookPin(true);
      useNotebookStore.getState().setNotebookPin(false);
      expect(useNotebookStore.getState().isNotebookPinned).toBe(false);
    });
  });

  // ── Width ──────────────────────────────────────────────────────
  describe('setNotebookWidth / getNotebookWidth', () => {
    test('sets and gets width', () => {
      useNotebookStore.getState().setNotebookWidth('400px');
      expect(useNotebookStore.getState().getNotebookWidth()).toBe('400px');
    });

    test('defaults to empty string', () => {
      expect(useNotebookStore.getState().getNotebookWidth()).toBe('');
    });
  });

  // ── Active tab ─────────────────────────────────────────────────
  describe('setNotebookActiveTab', () => {
    test('sets active tab to dictionary', () => {
      useNotebookStore.getState().setNotebookActiveTab('dictionary');
      expect(useNotebookStore.getState().notebookActiveTab).toBe('dictionary');
    });

    test('sets active tab to notes', () => {
      useNotebookStore.getState().setNotebookActiveTab('dictionary');
      useNotebookStore.getState().setNotebookActiveTab('notes');
      expect(useNotebookStore.getState().notebookActiveTab).toBe('notes');
    });

    test('defaults to notes', () => {
      expect(useNotebookStore.getState().notebookActiveTab).toBe('notes');
    });
  });

  // ── Initial state ──────────────────────────────────────────────
  describe('initial state', () => {
    test('has correct defaults', () => {
      const state = useNotebookStore.getState();
      expect(state.notebookWidth).toBe('');
      expect(state.isNotebookVisible).toBe(false);
      expect(state.isNotebookPinned).toBe(false);
      expect(state.notebookActiveTab).toBe('notes');
    });
  });
});
