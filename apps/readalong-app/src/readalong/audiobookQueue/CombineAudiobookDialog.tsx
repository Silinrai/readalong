// Readalong: pick a book and its audiobook (bought elsewhere) and send both to
// the PC, which matches the narration to the text sentence by sentence. The
// finished book comes back into the library like a voiced one: the narrator
// reads it and the sentence being read is highlighted.
import { useEffect, useState } from 'react';
import { MdAudiotrack, MdClose, MdMenuBook } from 'react-icons/md';
import Dialog from '@/components/Dialog';
import { BoxedList } from '@/components/settings/primitives';
import { useEnv } from '@/context/EnvContext';
import { useFileSelector } from '@/hooks/useFileSelector';
import { useTranslation } from '@/hooks/useTranslation';
import { eventDispatcher } from '@/utils/event';
import { useAudiobookQueueStore } from './queueStore';
import { pickedFile, type PickedFile } from './sendFile';
import { useQueueClient } from './useQueueConnection';

interface Props {
  isOpen: boolean;
  onClose: () => void;
  /** Opens the queue screen (to connect a PC, or to watch the upload). */
  onOpenQueue: () => void;
}

export const AUDIO_EXTENSIONS = ['m4b', 'm4a', 'mp3', 'aac', 'ogg', 'opus', 'flac', 'wav'];

const extensionOf = (name: string) => name.split('.').pop()?.toLowerCase() ?? '';

/** Parts in listening order: "Part 2" before "Part 10". */
export const sortParts = <T extends { name: string }>(files: T[]): T[] =>
  [...files].sort((a, b) =>
    a.name.localeCompare(b.name, undefined, {
      numeric: true,
      sensitivity: 'base',
    }),
  );

const CombineAudiobookDialog: React.FC<Props> = ({ isOpen, onClose, onOpenQueue }) => {
  const _ = useTranslation();
  const { appService } = useEnv();
  const client = useQueueClient();
  const { selectFiles } = useFileSelector(appService, _);
  const combine = useAudiobookQueueStore((s) => s.combine);
  const [epub, setEpub] = useState<PickedFile | null>(null);
  const [audio, setAudio] = useState<PickedFile[]>([]);
  const [problem, setProblem] = useState('');

  useEffect(() => {
    if (!isOpen) {
      setEpub(null);
      setAudio([]);
      setProblem('');
    }
  }, [isOpen]);

  const chooseEpub = async () => {
    setProblem('');
    const { files, error } = await selectFiles({
      type: 'books',
      multiple: false,
    });
    if (error) return setProblem(error);
    const file = files[0] && pickedFile(files[0], appService);
    if (!file) return;
    if (extensionOf(file.name) !== 'epub') {
      return setProblem(_('Choose an EPUB file. "{{name}}" is not one.', { name: file.name }));
    }
    setEpub(file);
  };

  const chooseAudio = async () => {
    setProblem('');
    const { files, error, cancelled } = await selectFiles({
      type: 'audio',
      multiple: true,
      // The picker drops other types without a word, which looks like nothing
      // was chosen. Take everything and check below, where we can say why.
      extensions: ['*'],
    });
    if (cancelled) return;
    if (error) return setProblem(error);
    // Android reports a cancelled pick, so an empty answer means it lost the file.
    if (!files.length && appService?.isAndroidApp) {
      return setProblem(_('The phone did not hand over a file. Try choosing it again.'));
    }
    const picked = files.map((f) => pickedFile(f, appService)).filter((f): f is PickedFile => !!f);
    const wrong = picked.filter((f) => !AUDIO_EXTENSIONS.includes(extensionOf(f.name)));
    if (wrong.length) {
      setProblem(
        _('Not audiobook files: {{names}}. Use .m4b, .m4a or .mp3.', {
          names: wrong.map((f) => f.name).join(', '),
        }),
      );
    }
    const ok = picked.filter((f) => !wrong.includes(f));
    if (ok.length) setAudio(sortParts(ok));
  };

  const start = async () => {
    if (!client || !epub || !audio.length) return;
    const files = { epub, audio };
    onClose();
    onOpenQueue();
    const sent = await combine(client, files);
    if (sent === 'cancelled') return;
    eventDispatcher.dispatch('toast', {
      type: sent ? 'info' : 'error',
      timeout: 6000,
      message: sent
        ? _("Sent to the PC. The book will be in your library when it's synced.")
        : _("The audiobook couldn't be sent. See the queue for why."),
    });
  };

  const sizeOf = (f: PickedFile) =>
    f.size ? ` · ${(f.size / (1024 * 1024)).toFixed(f.size > 1024 ** 3 ? 0 : 1)} MB` : '';

  return (
    <Dialog
      isOpen={isOpen}
      onClose={onClose}
      title={_('Combine Audiobook')}
      boxClassName='sm:min-w-[480px] sm:max-w-xl'
    >
      <div className='space-y-5 px-1 pb-6 pt-2'>
        {!client ? (
          <div className='space-y-3'>
            <p className='text-sm'>{_('Connect to your PC first. It does the combining.')}</p>
            <button
              type='button'
              className='btn btn-primary min-h-11 w-full'
              onClick={() => {
                onClose();
                onOpenQueue();
              }}
            >
              {_('Set Up the PC')}
            </button>
          </div>
        ) : (
          <>
            <p className='text-base-content/70 text-sm'>
              {_(
                'Pick a book and its audiobook. Your PC listens to the narration and matches it to the text, so the sentence being read is highlighted as you listen.',
              )}
            </p>

            <BoxedList title={_('Book')}>
              <div className='flex items-center gap-3 px-4 py-3'>
                <MdMenuBook size={22} className='text-base-content/60 shrink-0' />
                <span className='min-w-0 flex-1 truncate text-sm'>
                  {epub ? (
                    epub.name + sizeOf(epub)
                  ) : (
                    <span className='text-base-content/60'>{_('No book chosen')}</span>
                  )}
                </span>
                <button
                  type='button'
                  className='btn btn-sm min-h-11'
                  onClick={() => void chooseEpub()}
                >
                  {epub ? _('Change') : _('Choose EPUB')}
                </button>
              </div>
            </BoxedList>

            <BoxedList
              title={_('Audiobook')}
              description={_(
                'One .m4b or .mp3 file, or all the parts of the book (they are played in name order).',
              )}
            >
              {audio.length > 0 && (
                <ul className='max-h-48 overflow-y-auto px-2 pt-2'>
                  {audio.map((f, i) => (
                    <li key={`${i}-${f.name}`} className='flex min-h-11 items-center gap-3 px-2'>
                      <MdAudiotrack size={20} className='text-base-content/60 shrink-0' />
                      <span className='min-w-0 flex-1 truncate text-sm'>{f.name + sizeOf(f)}</span>
                      <button
                        type='button'
                        className='hover:bg-base-content/10 inline-flex h-11 w-11 items-center justify-center rounded-full'
                        aria-label={_('Remove {{name}}', { name: f.name })}
                        onClick={() => setAudio(audio.filter((_f, j) => j !== i))}
                      >
                        <MdClose size={18} />
                      </button>
                    </li>
                  ))}
                </ul>
              )}
              <div className='flex items-center gap-3 px-4 py-3'>
                {audio.length === 0 && (
                  <>
                    <MdAudiotrack size={22} className='text-base-content/60 shrink-0' />
                    <span className='text-base-content/60 min-w-0 flex-1 text-sm'>
                      {_('No audiobook chosen')}
                    </span>
                  </>
                )}
                <button
                  type='button'
                  className={audio.length ? 'btn btn-sm min-h-11 w-full' : 'btn btn-sm min-h-11'}
                  onClick={() => void chooseAudio()}
                >
                  {audio.length ? _('Choose Different Files') : _('Choose Audiobook')}
                </button>
              </div>
            </BoxedList>

            {problem && (
              <p role='alert' className='bg-warning/15 rounded-lg px-3 py-2 text-sm'>
                {problem}
              </p>
            )}

            <p className='text-base-content/60 text-xs'>
              {_(
                'The files go to your PC over Tailscale, so keep it on until they are sent. A 16-hour audiobook takes about half an hour to combine once it is there.',
              )}
            </p>

            <button
              type='button'
              className='btn btn-primary min-h-11 w-full'
              disabled={!epub || audio.length === 0}
              onClick={() => void start()}
            >
              {_('Combine')}
            </button>
          </>
        )}
      </div>
    </Dialog>
  );
};

export default CombineAudiobookDialog;
