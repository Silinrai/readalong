import { Book } from '@/types/book';

/**
 * Collects the library rows each import of a batch produced.
 *
 * `importBook` appends to the batch's `library` array, and that includes rows
 * it does not return: the deleted row left under the old hash when a new
 * version replaces a book. The store must get those too, or the old copy comes
 * back on the next start. Each row is handed over once, so a later import in
 * the batch cannot overwrite an edit made to an earlier one meanwhile.
 */
export const createImportedRowsCollector = (library: Book[]) => {
  let handedOver = library.length;
  return (imported: Book): Book[] => {
    const rows = library.slice(handedOver);
    handedOver = library.length;
    return [...rows, imported];
  };
};
