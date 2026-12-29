import { useEffect, useRef } from 'react';

/**
 * Readalong: save a settings control's value when the reader changes it, and not
 * for showing it. Settings panels saved every value on opening, which copied one
 * book's own values to all books and undid changes still waiting in the relayout
 * queue. Compares with the last value seen here, not with the stored one: that
 * one lags behind the queue, so going back to it would look like no change.
 */
export const useSaveOnChange = <T>(value: T, save: () => void) => {
  const last = useRef(value);
  useEffect(() => {
    if (last.current === value) return;
    last.current = value;
    save();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);
};
