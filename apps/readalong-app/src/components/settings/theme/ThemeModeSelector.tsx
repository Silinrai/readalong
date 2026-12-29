import clsx from 'clsx';
import React from 'react';
import { MdOutlineLightMode, MdOutlineDarkMode, MdOutlineSensors } from 'react-icons/md';
import { TbSunMoon } from 'react-icons/tb';
import { useTranslation } from '@/hooks/useTranslation';
import { ThemeMode } from '@/styles/themes';
import { SettingLabel } from '../primitives';

interface ThemeModeSelectorProps {
  themeMode: ThemeMode;
  onThemeModeChange: (mode: ThemeMode) => void;
  /** When true, shows Ambient Mode (driven by the light sensor) as a fourth segment. */
  hasAmbientLightSensor?: boolean;
  'data-setting-id'?: string;
}

const ThemeModeSelector: React.FC<ThemeModeSelectorProps> = ({
  themeMode,
  onThemeModeChange,
  hasAmbientLightSensor = false,
  'data-setting-id': settingId,
}) => {
  const _ = useTranslation();

  const segments: {
    mode: ThemeMode;
    title: string;
    icon: React.ReactNode;
  }[] = [
    { mode: 'auto', title: _('Auto Mode'), icon: <TbSunMoon /> },
    { mode: 'light', title: _('Light Mode'), icon: <MdOutlineLightMode /> },
    { mode: 'dark', title: _('Dark Mode'), icon: <MdOutlineDarkMode /> },
  ];

  if (hasAmbientLightSensor) {
    segments.push({
      mode: 'ambient',
      title: _('Ambient Mode'),
      icon: <MdOutlineSensors />,
    });
  }

  return (
    <div className='flex items-center justify-between px-4' data-setting-id={settingId}>
      <SettingLabel>{_('Theme Mode')}</SettingLabel>
      {/* Segmented control: adjacent, equally sized radio segments share
          a single track. No `gap` between them, so there is no dead space to
          mis-tap, and each segment is a full-height rectangle instead of a
          32px icon — far easier to hit on touch screens (issue #4831). */}
      <div
        role='radiogroup'
        aria-label={_('Theme Mode')}
        className='bg-base-200 inline-flex items-center rounded-full p-0.5'
      >
        {segments.map(({ mode, title, icon }) => {
          const active = themeMode === mode;
          return (
            <button
              key={mode}
              type='button'
              role='radio'
              aria-checked={active}
              aria-label={title}
              title={title}
              onClick={() => onThemeModeChange(mode)}
              className={clsx(
                'flex h-9 min-w-[2.75rem] items-center justify-center rounded-full px-3 text-lg transition-colors',
                'focus-visible:ring-base-content/15 focus-visible:outline-hidden focus-visible:ring-2',
                // e-ink: mark the active segment with a solid ``
                // fill (base-content bg, base-100 icon) instead of a border —
                // a bordered thumb would nest awkwardly inside the track's own
                // border. The track keeps its `` outline.
                active
                  ? 'bg-base-300 text-base-content shadow-xs'
                  : 'text-base-content/60 hover:text-base-content',
              )}
            >
              {icon}
            </button>
          );
        })}
      </div>
    </div>
  );
};

export default ThemeModeSelector;
