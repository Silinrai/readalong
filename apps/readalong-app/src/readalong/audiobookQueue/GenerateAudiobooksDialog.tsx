// Readalong: send the selected books to the PC to be voiced. The voices here
// are VoiceStudio's (the PC's), not the phone's read-aloud voices: they're
// listed from the PC and can be previewed before sending.
import clsx from 'clsx';
import { useEffect, useRef, useState } from 'react';
import { MdPause, MdPlayArrow, MdRefresh } from 'react-icons/md';
import Dialog from '@/components/Dialog';
import { BoxedList } from '@/components/settings/primitives';
import { useTranslation } from '@/hooks/useTranslation';
import { eventDispatcher } from '@/utils/event';
import { type BookToSend, useAudiobookQueueStore } from './queueStore';
import type { QueueJob, VoiceProfile } from './types';
import { deletedVoice, pickVoice, rememberVoice } from './voiceChoice';
import { useQueueClient } from './useQueueConnection';

interface Props {
  isOpen: boolean;
  books: BookToSend[];
  onClose: () => void;
  /** Opens the queue screen (to connect a PC, or to watch the books). */
  onOpenQueue: () => void;
  /** Voice Again: a book the PC already has, to voice in another voice. */
  revoice?: QueueJob | null;
}

/** "English · A warm narrator", from what VoiceStudio says about a voice. */
const voiceDetails = (p: VoiceProfile) =>
  [p.language && p.language !== 'Auto' ? p.language : '', p.description?.trim()]
    .filter(Boolean)
    .join(' · ');

const GenerateAudiobooksDialog: React.FC<Props> = ({
  isOpen,
  books,
  onClose,
  onOpenQueue,
  revoice,
}) => {
  const _ = useTranslation();
  const client = useQueueClient();
  const { profiles, loadProfiles, submit, act, profilesError } = useAudiobookQueueStore();
  const [profile, setProfile] = useState('');
  const [priority, setPriority] = useState(0);
  const [sending, setSending] = useState(false);
  const [playing, setPlaying] = useState('');
  // Whether the PC answered (with voices, none, or an error). With no voice
  // list, the PC voices the book with its own default voice.
  const [profilesLoaded, setProfilesLoaded] = useState(false);
  const audioRef = useRef<HTMLAudioElement | null>(null);

  // Voice Again: the voice the book has now. A book sent without a choice
  // got the PC's default of that time, which may have changed since, so
  // no voice is marked as its current one then.
  const currentVoice = revoice?.profile || undefined;
  const gone = deletedVoice(profiles, currentVoice);

  const reloadVoices = () => {
    if (!client) return;
    setProfilesLoaded(false);
    void loadProfiles(client).finally(() => setProfilesLoaded(true));
  };
  useEffect(() => {
    if (isOpen) reloadVoices();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, client]);

  useEffect(() => {
    // The voice used last time, else the PC's default (and again if the
    // chosen voice is gone: renamed or deleted on the PC, or another PC).
    if (profiles.length && !profiles.some((p) => p.name === profile)) {
      setProfile(pickVoice(profiles, currentVoice));
    }
  }, [profiles, profile, currentVoice]);

  useEffect(() => {
    if (!isOpen) {
      audioRef.current?.pause();
      setPlaying('');
    }
  }, [isOpen]);

  const preview = (id: string) => {
    if (!client) return;
    if (playing === id) {
      audioRef.current?.pause();
      setPlaying('');
      return;
    }
    audioRef.current?.pause();
    const audio = new Audio(client.profileAudioUrl(id));
    // Another voice may be playing by the time this one stops or fails.
    const stopped = () => {
      if (audioRef.current === audio) setPlaying('');
    };
    audio.onended = stopped;
    audioRef.current = audio;
    setPlaying(id);
    void audio.play().catch(stopped);
  };

  const sendRevoice = async (job: QueueJob) => {
    if (!client) return;
    setSending(true);
    audioRef.current?.pause();
    rememberVoice(profile);
    onClose();
    onOpenQueue();
    let created: boolean | null = null;
    await act(client, async () => {
      const result = await client.revoice(job.id, profile, priority);
      created = result.created;
      return result;
    });
    setSending(false);
    if (created === null) return; // the queue screen shows the error
    eventDispatcher.dispatch('toast', {
      type: 'info',
      timeout: 5000,
      message: created
        ? _('Voicing "{{title}}" again with {{voice}}', { title: job.title, voice: profile })
        : _('Already in the queue with this voice'),
    });
  };

  const send = async () => {
    if (revoice) return sendRevoice(revoice);
    if (!client || !books.length) return;
    rememberVoice(profile);
    setSending(true);
    audioRef.current?.pause();
    onClose();
    onOpenQueue();
    const result = await submit(client, books, profile, priority);
    setSending(false);
    eventDispatcher.dispatch('toast', {
      type: result.failed ? 'warning' : 'info',
      timeout: 5000,
      message: [
        result.created ? _('Sent to the PC: {{count}}', { count: result.created }) : '',
        result.existing ? _('Already in the queue: {{count}}', { count: result.existing }) : '',
        result.failed ? _('Not sent: {{count}}', { count: result.failed }) : '',
      ]
        .filter(Boolean)
        .join(' · '),
    });
  };

  return (
    <Dialog
      isOpen={isOpen}
      onClose={onClose}
      title={revoice ? _('Voice Again') : _('Generate Audiobooks')}
      boxClassName='sm:min-w-[480px] sm:max-w-xl sm:h-[80vh]!'
    >
      <div className='space-y-5 px-1 pb-6 pt-2'>
        {!client ? (
          <div className='space-y-3'>
            <p className='text-sm'>{_('Connect to your PC first.')}</p>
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
            {revoice ? (
              <BoxedList title={_('Book')}>
                <div className='px-4 py-2 text-sm'>
                  <p className='truncate'>{revoice.title}</p>
                  <p className='text-base-content/60 text-xs'>
                    {_('Voiced now with {{voice}}', {
                      voice: revoice.profile || _("the PC's default voice at the time"),
                    })}
                  </p>
                </div>
              </BoxedList>
            ) : (
              <BoxedList title={_('Books ({{count}})', { count: books.length })}>
                <ul className='max-h-40 overflow-y-auto px-4 py-2 text-sm'>
                  {books.map((b) => (
                    <li key={b.filename} className='truncate py-1'>
                      {b.title}
                    </li>
                  ))}
                </ul>
              </BoxedList>
            )}

            <BoxedList
              title={_('PC Voice')}
              description={_(
                "Your VoiceStudio voices on the PC. They're separate from the phone's read-aloud voices.",
              )}
            >
              <div className='flex items-center justify-end px-2 pt-1'>
                <button
                  type='button'
                  className='btn btn-ghost btn-sm min-h-11 gap-1'
                  disabled={!profilesLoaded}
                  onClick={reloadVoices}
                >
                  <MdRefresh size={18} /> {_('Refresh Voices')}
                </button>
              </div>
              {gone && (
                <p role='status' className='bg-warning/15 mx-3 rounded-lg px-3 py-2 text-sm'>
                  {currentVoice
                    ? _('This book was voiced with "{{voice}}", which is no longer on the PC.', {
                        voice: gone,
                      })
                    : _(
                        'The voice you used last time, "{{voice}}", is no longer on the PC. Check the voice selected below.',
                        { voice: gone },
                      )}
                </p>
              )}
              <div role='radiogroup' aria-label={_('PC Voice')} className='py-1'>
                {profiles.length === 0 && (
                  <p className='text-base-content/70 px-4 py-3 text-sm'>
                    {!profilesLoaded
                      ? _('Loading voices from the PC…')
                      : profilesError
                        ? `${profilesError} ${_("The book will use the PC's default voice.")}`
                        : _("No saved voices on the PC. The book will use the PC's default voice.")}
                  </p>
                )}
                {profiles.map((p) => (
                  <div key={p.id} className='flex min-h-12 items-center gap-2 px-2'>
                    <label className='flex min-h-11 flex-1 cursor-pointer items-center gap-3 px-2'>
                      <input
                        type='radio'
                        name='pc-voice'
                        className='radio radio-sm radio-primary'
                        checked={profile === p.name}
                        onChange={() => setProfile(p.name)}
                      />
                      <span className='min-w-0 text-sm'>
                        <span className='block'>
                          {p.name}
                          {p.default && (
                            <span className='text-base-content/60 ms-2 text-xs'>
                              {_('Default')}
                            </span>
                          )}
                          {currentVoice === p.name && (
                            <span className='text-base-content/60 ms-2 text-xs'>
                              {_('Current')}
                            </span>
                          )}
                        </span>
                        {voiceDetails(p) && (
                          <span className='text-base-content/60 block truncate text-xs'>
                            {voiceDetails(p)}
                          </span>
                        )}
                      </span>
                    </label>
                    <button
                      type='button'
                      className='hover:bg-base-content/10 inline-flex h-11 w-11 items-center justify-center rounded-full'
                      aria-label={
                        playing === p.id
                          ? _('Stop Preview')
                          : _('Preview {{name}}', { name: p.name })
                      }
                      onClick={() => preview(p.id)}
                    >
                      {playing === p.id ? <MdPause size={20} /> : <MdPlayArrow size={20} />}
                    </button>
                  </div>
                ))}
              </div>
            </BoxedList>

            <BoxedList title={_('Priority')}>
              <div role='radiogroup' aria-label={_('Priority')} className='flex gap-2 p-3'>
                {[
                  { value: 0, label: _('Normal') },
                  { value: 5, label: _('First in Line') },
                ].map((o) => (
                  <button
                    key={o.value}
                    type='button'
                    role='radio'
                    aria-checked={priority === o.value}
                    onClick={() => setPriority(o.value)}
                    className={clsx(
                      'min-h-11 flex-1 rounded-full border px-3 text-sm',
                      priority === o.value
                        ? 'border-primary bg-primary/15'
                        : 'border-base-content/20',
                    )}
                  >
                    {o.label}
                  </button>
                ))}
              </div>
            </BoxedList>

            <button
              type='button'
              className='btn btn-primary min-h-11 w-full'
              disabled={
                sending ||
                (!revoice && !books.length) ||
                !profilesLoaded ||
                (profiles.length > 0 && !profile) ||
                (!!revoice && profile === currentVoice)
              }
              onClick={() => void send()}
            >
              {revoice
                ? _('Voice Again with This Voice')
                : books.length === 1
                  ? _('Send to the PC')
                  : _('Send {{count}} Books to the PC', { count: books.length })}
            </button>
          </>
        )}
      </div>
    </Dialog>
  );
};

export default GenerateAudiobooksDialog;
