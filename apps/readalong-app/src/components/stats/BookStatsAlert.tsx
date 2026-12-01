import React from 'react';
import Alert from '@/components/Alert';
import ModalPortal from '@/components/ModalPortal';
import { useTranslation } from '@/hooks/useTranslation';
import type { StatisticsDb } from '@/services/statistics/statisticsDb';
import type { StatBook } from '@/types/statistics';
import { eventDispatcher } from '@/utils/event';

/** A change to the statistics entries (#7494). */
export type BookStatsAction =
  | { type: 'delete'; book: StatBook }
  | { type: 'merge'; source: StatBook; target: StatBook };

interface BookStatsAlertProps {
  db: StatisticsDb;
  action: BookStatsAction;
  onClose: () => void;
  onDone: () => void;
}

/** Confirms, then deletes a book's reading statistics or merges one entry into another. */
const BookStatsAlert: React.FC<BookStatsAlertProps> = ({ db, action, onClose, onDone }) => {
  const _ = useTranslation();
  const merge = action.type === 'merge';

  const handleConfirm = async () => {
    try {
      if (action.type === 'merge') {
        await db.mergeBook(action.source.bookMd5, action.target);
      } else {
        await db.deleteBook(action.book.bookMd5);
      }
      onDone();
    } catch (err) {
      console.error('Failed to change reading statistics:', err);
      eventDispatcher.dispatch('toast', {
        type: 'error',
        message: merge
          ? _('Failed to merge reading statistics')
          : _('Failed to delete reading statistics'),
      });
    }
    onClose();
  };

  return (
    <ModalPortal>
      {action.type === 'merge' ? (
        <Alert
          title={_('Merge “{{source}}” into “{{target}}”?', {
            source: action.source.title,
            target: action.target.title,
          })}
          message={_(
            'Its reading time moves to the other book on this device. This can’t be undone.',
          )}
          confirmLabel={_('Merge')}
          confirmButtonClassName='btn-contrast'
          onCancel={onClose}
          onConfirm={handleConfirm}
        />
      ) : (
        <Alert
          title={_('Delete the reading statistics of “{{title}}”?', { title: action.book.title })}
          message={_('Its reading time is removed from this device. This can’t be undone.')}
          confirmLabel={_('Delete')}
          confirmButtonClassName='btn-error'
          onCancel={onClose}
          onConfirm={handleConfirm}
        />
      )}
    </ModalPortal>
  );
};

export default BookStatsAlert;
