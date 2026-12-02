import clsx from 'clsx';
import React, { useEffect, useState } from 'react';
import { MdChevronRight } from 'react-icons/md';
import { RiGoogleLine, RiHeadphoneLine } from 'react-icons/ri';
import { useTranslation } from '@/hooks/useTranslation';
import { useSettingsStore } from '@/store/settingsStore';
import { useABSServerStore } from '@/store/absServerStore';
import ABSForm from './integrations/ABSForm';
import GoogleDriveForm from './integrations/GoogleDriveForm';
import SubPageHeader from './SubPageHeader';
import { SectionTitle, SettingLabel } from './primitives';

type SubPage = 'gdrive' | 'audiobookshelf' | null;

/**
 * Readalong's connections: Google Drive (sign-in and the synced folder) and
 * Audiobookshelf servers. Each row opens its own sub-page.
 */
const IntegrationsPanel: React.FC = () => {
  const _ = useTranslation();
  const { settings, requestedSubPage, setRequestedSubPage } = useSettingsStore();
  const absServers = useABSServerStore((s) => s.servers);
  const absCount = absServers.filter((s) => !s.deletedAt).length;
  const [subPage, setSubPage] = useState<SubPage>(null);

  // Another screen can ask for a sub-page before opening Settings.
  useEffect(() => {
    if (!requestedSubPage) return;
    if (requestedSubPage === 'gdrive' || requestedSubPage === 'cloudsync') setSubPage('gdrive');
    else if (requestedSubPage === 'audiobookshelf') setSubPage('audiobookshelf');
    setRequestedSubPage(null);
  }, [requestedSubPage, setRequestedSubPage]);

  if (subPage === 'gdrive')
    return (
      <div className='my-4 w-full'>
        <SubPageHeader
          parentLabel={_('Integrations')}
          currentLabel={_('Google Drive')}
          description={_('Sign in to Google Drive to bring in books and audiobooks from it.')}
          onBack={() => setSubPage(null)}
        />
        <GoogleDriveForm />
      </div>
    );
  if (subPage === 'audiobookshelf')
    return (
      <div className='my-4 w-full'>
        <ABSForm onBack={() => setSubPage(null)} />
      </div>
    );

  const gdriveStatus = settings.googleDrive?.enabled ? _('Connected') : _('Not connected');
  const absStatus = absCount > 0 ? _('{{count}} server', { count: absCount }) : _('No servers');

  return (
    <div className='my-4 w-full space-y-6'>
      <div className='w-full'>
        <SectionTitle className='mb-2'>{_('Integrations')}</SectionTitle>
        <div className='card border-base-200 bg-base-100 overflow-hidden border'>
          <div className='divide-base-200 divide-y'>
            <IntegrationRow
              icon={RiGoogleLine}
              title={_('Google Drive')}
              status={gdriveStatus}
              onClick={() => setSubPage('gdrive')}
            />
            <IntegrationRow
              icon={RiHeadphoneLine}
              title={_('Audiobookshelf')}
              status={absStatus}
              onClick={() => setSubPage('audiobookshelf')}
            />
          </div>
        </div>
      </div>
    </div>
  );
};

interface IntegrationRowProps {
  icon: React.ElementType;
  title: string;
  status: string;
  onClick: () => void;
}

const IntegrationRow: React.FC<IntegrationRowProps> = ({ icon: Icon, title, status, onClick }) => {
  return (
    <button
      type='button'
      onClick={onClick}
      className={clsx(
        'group flex w-full items-center gap-3 px-4 py-3 text-left',
        'transition-colors duration-(--motion-instant)',
        'focus-visible:ring-base-content/15 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-inset',
      )}
    >
      <span
        className={clsx(
          'flex h-9 w-9 shrink-0 items-center justify-center rounded-full',
          'bg-base-200 text-base-content/70',
          'transition-colors duration-(--motion-instant)',
          'group-hover:bg-base-300/70',
        )}
      >
        <Icon className='h-5 w-5' />
      </span>
      <div className='flex min-w-0 flex-1 flex-col gap-0.5'>
        <SettingLabel>{title}</SettingLabel>
        <span className='text-base-content/65 truncate text-[0.85em]'>{status}</span>
      </div>
      <MdChevronRight className='text-base-content/50 h-5 w-5 shrink-0' />
    </button>
  );
};

export default IntegrationsPanel;
