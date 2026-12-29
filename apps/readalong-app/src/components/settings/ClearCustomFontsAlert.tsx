import React from 'react';
import Alert from '@/components/Alert';
import ModalPortal from '@/components/ModalPortal';
import { useEnv } from '@/context/EnvContext';
import { useTranslation } from '@/hooks/useTranslation';
import { useCustomFontStore } from '@/store/customFontStore';

/** Confirms, then deletes every imported font. */
const ClearCustomFontsAlert: React.FC<{ onClose: () => void }> = ({ onClose }) => {
  const _ = useTranslation();
  const { envConfig, appService } = useEnv();
  const { getAllFonts, removeFont, saveCustomFonts } = useCustomFontStore();

  const handleConfirm = () => {
    getAllFonts().forEach((font) => {
      if (removeFont(font.id)) {
        appService?.deleteFont(font);
      }
    });
    saveCustomFonts(envConfig);
    onClose();
  };

  return (
    <ModalPortal>
      <Alert
        title={_('Delete all custom fonts?')}
        message={_('Every font you imported is deleted. This can’t be undone.')}
        confirmLabel={_('Delete')}
        confirmButtonClassName='btn-error'
        onCancel={onClose}
        onConfirm={handleConfirm}
      />
    </ModalPortal>
  );
};

export default ClearCustomFontsAlert;
