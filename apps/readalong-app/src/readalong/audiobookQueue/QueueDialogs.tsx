// Readalong: the audiobook-queue dialogs, mounted once on the library page,
// plus the background import of finished audiobooks.
import type { SelectedFile } from '@/hooks/useFileSelector';
import AudiobookQueueDialog from './AudiobookQueueDialog';
import CombineAudiobookDialog from './CombineAudiobookDialog';
import GenerateAudiobooksDialog from './GenerateAudiobooksDialog';
import { useQueueUi } from './queueUi';
import { useAudiobookAutoImport, useDriveInboxImport } from './useQueueConnection';

type ImportBooks = (
  files: SelectedFile[],
  groupId?: string,
  options?: { silent?: boolean },
) => Promise<{ importedCount: number; failedPaths: string[] }>;

const QueueDialogs: React.FC<{
  libraryLoaded: boolean;
  importBooks: ImportBooks;
}> = ({ libraryLoaded, importBooks }) => {
  const {
    queueOpen,
    generateBooks,
    revoiceJob,
    combineOpen,
    openQueue,
    closeQueue,
    closeGenerate,
    closeCombine,
  } = useQueueUi();
  useAudiobookAutoImport(libraryLoaded, importBooks);
  useDriveInboxImport(libraryLoaded, importBooks);
  return (
    <>
      <AudiobookQueueDialog isOpen={queueOpen} onClose={closeQueue} />
      <CombineAudiobookDialog isOpen={combineOpen} onClose={closeCombine} onOpenQueue={openQueue} />
      <GenerateAudiobooksDialog
        isOpen={!!generateBooks || !!revoiceJob}
        books={generateBooks ?? []}
        revoice={revoiceJob}
        onClose={closeGenerate}
        onOpenQueue={openQueue}
      />
    </>
  );
};

export default QueueDialogs;
