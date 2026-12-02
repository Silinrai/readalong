// Readalong: the tick on a cover while books are being selected.
import clsx from 'clsx';
import { MdCheck } from 'react-icons/md';

export const SelectionMark = ({ selected }: { selected: boolean }) => (
  <span
    className={clsx('ra-selection-mark', selected && 'ra-selection-mark-on')}
    aria-hidden='true'
  >
    <MdCheck />
  </span>
);
