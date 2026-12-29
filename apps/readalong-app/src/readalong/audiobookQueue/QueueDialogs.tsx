// Readalong: the audiobook-queue dialogs, mounted once on the library page,
// plus the background import of finished audiobooks.
import { useEffect } from 'react';
import { useEnv } from '@/context/EnvContext';
import AudiobookQueueDialog from './AudiobookQueueDialog';
import CombineAudiobookDialog from './CombineAudiobookDialog';
import GenerateAudiobooksDialog from './GenerateAudiobooksDialog';
import type { ImportBooks } from './importRunner';
import { useQueueUi } from './queueUi';
import { removeLeftoverCopies } from './sendFile';
import { useAudiobookAutoImport, useDriveInboxImport } from './useQueueConnection';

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
  const { appService } = useEnv();
  useEffect(() => {
    if (appService) void removeLeftoverCopies(appService);
  }, [appService]);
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
