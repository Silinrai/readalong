import React, { useEffect, useState } from 'react';
import { useEnv } from '@/context/EnvContext';
import { useTranslation } from '@/hooks/useTranslation';
import { ensureCustomTTSServicesLoaded, useCustomTTSStore } from '@/store/customTTSStore';
import { BoxedList, NavigationRow } from './primitives';
import clsx from 'clsx';
import { MdAdd } from 'react-icons/md';
import SubPageHeader from './SubPageHeader';
import CustomTTSServiceEditor from './CustomTTSServiceEditor';

const AddButton: React.FC<{ label: string; onClick: () => void }> = ({ label, onClick }) => (
  <button
    type='button'
    onClick={onClick}
    className={clsx(
      'group flex h-11 items-center justify-center gap-2.5',
      'border-base-200 bg-base-100 rounded-lg border px-4',
      'text-base-content text-sm font-medium',
      'transition-colors duration-(--motion-instant)',
      'hover:border-base-300 hover:bg-base-300/40',
      'active:bg-base-200/80',
      'focus-visible:ring-base-content/15 focus-visible:outline-hidden focus-visible:ring-2',
    )}
  >
    <span
      className={clsx(
        'flex h-5 w-5 items-center justify-center rounded-full',
        'bg-base-200 text-base-content/60',
        'transition-colors duration-(--motion-instant)',
        'group-hover:bg-base-content group-hover:text-base-100',
      )}
    >
      <MdAdd className='h-3.5 w-3.5' />
    </span>
    <span className='line-clamp-1'>{label}</span>
  </button>
);

// undefined: the list; null: a new service; a string: that service.
type Editing = string | null | undefined;

const CustomTTSServices: React.FC<{ onBack: () => void }> = ({ onBack }) => {
  const _ = useTranslation();
  const { envConfig } = useEnv();
  const [editing, setEditing] = useState<Editing>(undefined);
  const services = useCustomTTSStore((s) => s.services).filter((s) => !s.deletedAt);
  const backToList = () => setEditing(undefined);

  useEffect(() => {
    ensureCustomTTSServicesLoaded(envConfig);
  }, [envConfig]);

  if (editing !== undefined) {
    return (
      <CustomTTSServiceEditor
        key={editing ?? 'new'}
        service={services.find((s) => s.id === editing)}
        onBack={backToList}
      />
    );
  }

  return (
    <div className='my-4 w-full space-y-6'>
      <SubPageHeader
        parentLabel={_('TTS')}
        currentLabel={_('Custom TTS Services')}
        description={_(
          'Read aloud with your own OpenAI-compatible speech service, such as OpenAI or a self-hosted Kokoro server. Its voices appear in the voice list for every book.',
        )}
        onBack={onBack}
      />
      <div className='space-y-2'>
        {services.length > 0 && (
          <BoxedList cardClassName='overflow-hidden'>
            {services.map((s) => (
              <NavigationRow
                key={s.id}
                title={s.name}
                status={[s.model, s.disabled ? _('Disabled') : ''].filter(Boolean).join(' · ')}
                onClick={() => setEditing(s.id)}
              />
            ))}
          </BoxedList>
        )}
        <div className='grid grid-cols-1'>
          <AddButton label={_('Add TTS Service')} onClick={() => setEditing(null)} />
        </div>
      </div>
    </div>
  );
};

export default CustomTTSServices;
