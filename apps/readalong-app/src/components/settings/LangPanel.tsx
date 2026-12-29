import clsx from 'clsx';
import React, { useEffect, useState } from 'react';
import { useEnv } from '@/context/EnvContext';
import { useSaveOnChange } from '@/hooks/useSaveOnChange';
import { useTranslation } from '@/hooks/useTranslation';
import { useSettingsStore } from '@/store/settingsStore';
import { saveViewSettings } from '@/helpers/settings';
import { useResetViewSettings } from '@/hooks/useResetSettings';
import { TRANSLATED_LANGS } from '@/services/constants';
import { SettingsPanelPanelProp } from './SettingsDialog';
import { getDirFromLanguage } from '@/utils/rtl';
import { BoxedList, NavigationRow, SettingsRow, SettingsSelect } from './primitives';
import CustomDictionaries from './CustomDictionaries';

// Readalong: the app's language and the dictionaries used for look-ups.
const LangPanel: React.FC<SettingsPanelPanelProp> = ({ bookKey, onRegisterReset }) => {
  const _ = useTranslation();
  const { envConfig } = useEnv();
  const { settings, applyUILanguage, activeSettingsItemId, setActiveSettingsItemId } =
    useSettingsStore();

  const [uiLanguage, setUILanguage] = useState(settings.globalViewSettings.uiLanguage);
  const [showCustomDictionaries, setShowCustomDictionaries] = useState(false);

  // Deep-link: the dictionary popup's manage icon sets this id to open
  // Manage Dictionaries directly. Clear it once used so SettingsDialog's
  // scroll-to-element fallback doesn't fire again.
  useEffect(() => {
    if (activeSettingsItemId === 'settings.language.dictionaries.manage') {
      setShowCustomDictionaries(true);
      setActiveSettingsItemId(null);
    }
  }, [activeSettingsItemId, setActiveSettingsItemId]);

  const resetToDefaults = useResetViewSettings();

  const handleReset = () => {
    resetToDefaults({ uiLanguage: setUILanguage });
  };

  useEffect(() => {
    onRegisterReset(handleReset);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const getLangOptions = (langs: Record<string, string>) => {
    const options = Object.entries(langs).map(([value, label]) => ({ value, label }));
    options.sort((a, b) => a.label.localeCompare(b.label));
    options.unshift({ value: '', label: _('System Language') });
    return options;
  };

  useSaveOnChange(uiLanguage, () => {
    const { settings, patchSettings } = useSettingsStore.getState();
    const { globalViewSettings } = settings;
    const sameDir =
      getDirFromLanguage(uiLanguage) === getDirFromLanguage(globalViewSettings.uiLanguage);
    applyUILanguage(uiLanguage);
    // The app has one language, whatever the open book's scope is; the book's
    // copy follows, so it isn't kept as a setting of its own.
    void patchSettings(envConfig, { globalViewSettings: { ...globalViewSettings, uiLanguage } })
      .then(() => saveViewSettings(envConfig, bookKey, 'uiLanguage', uiLanguage, false, false))
      .then(() => {
        if (!sameDir) window.location.reload();
      });
  });

  if (showCustomDictionaries) {
    return (
      <div className='my-4 w-full'>
        <CustomDictionaries onBack={() => setShowCustomDictionaries(false)} />
      </div>
    );
  }

  return (
    <div className={clsx('my-4 w-full space-y-6')}>
      <BoxedList title={_('Language')} data-setting-id='settings.language.interfaceLanguage'>
        <SettingsRow label={_('Language')}>
          <SettingsSelect
            value={uiLanguage}
            onChange={(event) => setUILanguage(event.target.value)}
            ariaLabel={_('Language')}
            options={getLangOptions(TRANSLATED_LANGS)}
          />
        </SettingsRow>
      </BoxedList>

      <BoxedList
        title={_('Dictionaries')}
        data-setting-id='settings.language.dictionaries'
        cardClassName='overflow-hidden'
      >
        <NavigationRow
          title={_('Manage Dictionaries')}
          onClick={() => setShowCustomDictionaries(true)}
          className='h-14'
        />
      </BoxedList>
    </div>
  );
};

export default LangPanel;
