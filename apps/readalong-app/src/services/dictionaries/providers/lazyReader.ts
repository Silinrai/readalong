/**
 * Open a dictionary reader on first use and share it between lookups. A load
 * that fails keeps failing with the same error instead of re-opening the files.
 */
export const createLazyReader = <R>(load: () => Promise<R>): (() => Promise<R>) => {
  let promise: Promise<R> | null = null;
  return () => {
    promise ??= load().catch((err) => {
      throw err instanceof Error ? err : new Error(String(err));
    });
    return promise;
  };
};
