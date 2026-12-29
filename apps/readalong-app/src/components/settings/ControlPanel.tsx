import React, { useEffect, useRef, useState } from 'react';
import { useEnv } from '@/context/EnvContext';
import { useReaderStore } from '@/store/readerStore';
import { useSaveOnChange } from '@/hooks/useSaveOnChange';
import { useTranslation } from '@/hooks/useTranslation';
import { useBookDataStore } from '@/store/bookDataStore';
import { useSettingsStore } from '@/store/settingsStore';
import { useResetViewSettings } from '@/hooks/useResetSettings';
import { getStyles } from '@/utils/style';
import { getMaxInlineSize } from '@/utils/config';
import { saveSysSettings, saveViewSettings } from '@/helpers/settings';
import { ImageViewerGesture, PageTurnStyle } from '@/types/book';
import { SettingsPanelPanelProp } from './SettingsDialog';
import { annotationToolQuickActions } from '@/app/reader/components/annotator/AnnotationTools';
import { applyPageTurnAttributes } from '@/app/reader/hooks/useCapturedTurn';
import { resolveImageViewerGesture } from '@/app/reader/utils/iframeEventHandlers';
import { isTauriAppPlatform } from '@/services/environment';
import {
  BoxedList,
  NavigationRow,
  SettingsRow,
  SettingsSelect,
  SettingsSwitchRow,
} from './primitives';
import NumberInput from './NumberInput';
import PageTurnerSettings from './PageTurnerSettings';
import AnnotationToolbarCustomizer from './AnnotationToolbarCustomizer';
import { DEFAULT_ANNOTATION_TOOLBAR_ITEMS } from '@/utils/annotationToolbar';
import { canShareText } from '@/utils/share';
import { applyReduceMotion, pagesAnimate } from '@/utils/motion';
import { DEFAULT_SYSTEM_SETTINGS } from '@/services/constants';

const ControlPanel: React.FC<SettingsPanelPanelProp> = ({ bookKey, onRegisterReset }) => {
  const _ = useTranslation();
  const { envConfig, appService } = useEnv();
  const { getView, getViewSettings, recreateViewer } = useReaderStore();
  const { getBookData } = useBookDataStore();
  const { settings } = useSettingsStore();
  const bookData = getBookData(bookKey);
  const viewSettings = getViewSettings(bookKey) || settings.globalViewSettings;

  const [isScrolledMode, setScrolledMode] = useState(viewSettings.scrolled);
  const [noContinuousScroll, setNoContinuousScroll] = useState(viewSettings.noContinuousScroll);
  const [scrollingOverlap, setScrollingOverlap] = useState(viewSettings.scrollingOverlap);
  const [hideScrollbar, setHideScrollbar] = useState(viewSettings.hideScrollbar || false);
  const [showPaginationButtons, setShowPaginationButtons] = useState(
    viewSettings.showPaginationButtons,
  );
  const [stablePageNumbers, setStablePageNumbers] = useState(
    viewSettings.stablePageNumbers ?? true,
  );
  const [isDisableClick, setIsDisableClick] = useState(viewSettings.disableClick);
  const [isDisableSwipe, setIsDisableSwipe] = useState(viewSettings.disableSwipe);
  const [disablePullDownToBookmark, setDisablePullDownToBookmark] = useState(
    viewSettings.disablePullDownToBookmark ?? false,
  );
  const [fullscreenClickArea, setFullscreenClickArea] = useState(viewSettings.fullscreenClickArea);
  const [swapClickArea, setSwapClickArea] = useState(viewSettings.swapClickArea);
  const [isDisableDoubleClick, setIsDisableDoubleClick] = useState(viewSettings.disableDoubleClick);
  const [imageViewerGesture, setImageViewerGesture] = useState(
    resolveImageViewerGesture(viewSettings, !!bookData?.isFixedLayout),
  );
  const [enableAnnotationQuickActions, setEnableAnnotationQuickActions] = useState(
    viewSettings.enableAnnotationQuickActions,
  );
  const [annotationQuickAction, setAnnotationQuickAction] = useState(
    viewSettings.annotationQuickAction,
  );
  const [keepSelectionAfterLookup, setKeepSelectionAfterLookup] = useState(
    viewSettings.keepSelectionAfterLookup,
  );
  const [copyToNotebook, setCopyToNotebook] = useState(viewSettings.copyToNotebook);
  const [showToolbarCustomizer, setShowToolbarCustomizer] = useState(false);
  const [animated, setAnimated] = useState(viewSettings.animated);
  const [reduceMotion, setReduceMotion] = useState(!!settings.reduceMotion);
  const [pageTurnStyle, setPageTurnStyle] = useState(viewSettings.pageTurnStyle || 'push');
  const [alwaysShowStatusBar, setAlwaysShowStatusBar] = useState(settings.alwaysShowStatusBar);
  const [autoScreenBrightness, setAutoScreenBrightness] = useState(settings.autoScreenBrightness);
  const [swipeBrightnessGesture, setSwipeBrightnessGesture] = useState(
    settings.swipeBrightnessGesture,
  );
  const [screenWakeLock, setScreenWakeLock] = useState(settings.screenWakeLock);
  const [allowScript, setAllowScript] = useState(viewSettings.allowScript);

  const resetToDefaults = useResetViewSettings();
  const pageTurnerResetRef = useRef<() => void>(() => {});
  const canShare = canShareText(appService);

  // The layered styles need an engine with full View Transitions support or
  // the Tauri captured-turn fallback; engines like iOS 18 WebKit crash on
  // the VT turns, so on the web they only get Push (readalong#555).
  const turnStyleOptions = [
    { value: 'push', label: _('Push') },
    ...(appService?.supportsViewTransitionGroup || isTauriAppPlatform()
      ? [
          { value: 'slide', label: _('Slide') },
          { value: 'curl', label: _('Page Curl') },
        ]
      : []),
    // Only the captured and native turns draw the flip.
    ...(isTauriAppPlatform() ? [{ value: 'flip', label: _('Page Flip') }] : []),
  ];
  // On the web a synced flip turns as a curl.
  const shownTurnStyle = pageTurnStyle === 'flip' && !isTauriAppPlatform() ? 'curl' : pageTurnStyle;

  const handleReset = () => {
    resetToDefaults({
      scrolled: setScrolledMode,
      noContinuousScroll: setNoContinuousScroll,
      scrollingOverlap: setScrollingOverlap,
      hideScrollbar: setHideScrollbar,
      showPaginationButtons: setShowPaginationButtons,
      stablePageNumbers: setStablePageNumbers,
      disableClick: setIsDisableClick,
      disableSwipe: setIsDisableSwipe,
      disablePullDownToBookmark: setDisablePullDownToBookmark,
      swapClickArea: setSwapClickArea,
      animated: setAnimated,
      pageTurnStyle: setPageTurnStyle,
      allowScript: setAllowScript,
      fullscreenClickArea: setFullscreenClickArea,
      disableDoubleClick: setIsDisableDoubleClick,
      enableAnnotationQuickActions: setEnableAnnotationQuickActions,
      keepSelectionAfterLookup: setKeepSelectionAfterLookup,
      copyToNotebook: setCopyToNotebook,
    });
    saveViewSettings(
      envConfig,
      bookKey,
      'annotationToolbarItems',
      DEFAULT_ANNOTATION_TOOLBAR_ITEMS,
      false,
      true,
    );
    // Unset by default, so resetToDefaults has no value to give for these.
    setAnnotationQuickAction(null);
    void saveViewSettings(envConfig, bookKey, 'annotationQuickAction', null, false, true);
    setImageViewerGesture(resolveImageViewerGesture({}, !!bookData?.isFixedLayout));
    void saveViewSettings(envConfig, bookKey, 'imageViewerGesture', undefined, false, false);
    saveReduceMotion(!!DEFAULT_SYSTEM_SETTINGS.reduceMotion);
    setAlwaysShowStatusBar(DEFAULT_SYSTEM_SETTINGS.alwaysShowStatusBar!);
    setAutoScreenBrightness(DEFAULT_SYSTEM_SETTINGS.autoScreenBrightness!);
    setSwipeBrightnessGesture(DEFAULT_SYSTEM_SETTINGS.swipeBrightnessGesture!);
    setScreenWakeLock(DEFAULT_SYSTEM_SETTINGS.screenWakeLock!);
    pageTurnerResetRef.current();
  };

  useEffect(() => {
    onRegisterReset(handleReset);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useSaveOnChange(isScrolledMode, () => {
    saveViewSettings(envConfig, bookKey, 'scrolled', isScrolledMode);
    getView(bookKey)?.renderer.setAttribute('flow', isScrolledMode ? 'scrolled' : 'paginated');
    getView(bookKey)?.renderer.setAttribute(
      'max-inline-size',
      `${getMaxInlineSize(viewSettings)}px`,
    );
    getView(bookKey)?.renderer.setStyles?.(getStyles(viewSettings!));
    // `scrolled` decides which engine owns a swipe, so it has to push the turn
    // attributes through like every other input to that decision. Left stale,
    // the paginator keeps `turn-style`/no `no-swipe` from scroll flow and
    // animates the swipe itself while the interceptor — which recomputes
    // eligibility live — runs a captured turn over the top: three pages slide.
    applyTurnAttributes();
  });

  useSaveOnChange(noContinuousScroll, () => {
    saveViewSettings(envConfig, bookKey, 'noContinuousScroll', noContinuousScroll);
    if (noContinuousScroll) {
      getView(bookKey)?.renderer.setAttribute('no-continuous-scroll', '');
    } else {
      getView(bookKey)?.renderer.removeAttribute('no-continuous-scroll');
    }
  });

  useSaveOnChange(hideScrollbar, () => {
    saveViewSettings(envConfig, bookKey, 'hideScrollbar', hideScrollbar, false, false);
  });

  useSaveOnChange(scrollingOverlap, () => {
    saveViewSettings(envConfig, bookKey, 'scrollingOverlap', scrollingOverlap, false, false);
  });

  useSaveOnChange(showPaginationButtons, () => {
    saveViewSettings(
      envConfig,
      bookKey,
      'showPaginationButtons',
      showPaginationButtons,
      false,
      false,
    );
  });

  useSaveOnChange(stablePageNumbers, () => {
    saveViewSettings(envConfig, bookKey, 'stablePageNumbers', stablePageNumbers, false, false);
  });

  useSaveOnChange(isDisableClick, () => {
    saveViewSettings(envConfig, bookKey, 'disableClick', isDisableClick, false, false);
  });

  // The renderer reads `turn-style`/`no-swipe` at touchmove/touchend time, so
  // settings changes have to push the attributes through immediately rather
  // than waiting for the next recreateViewer pass.
  const applyTurnAttributes = () => {
    const view = getView(bookKey);
    const freshSettings = getViewSettings(bookKey);
    if (view && freshSettings) {
      applyPageTurnAttributes(view, freshSettings, !!bookData?.isFixedLayout);
    }
  };

  const applyAnimated = (value = animated) => {
    if (pagesAnimate({ animated: value })) {
      getView(bookKey)?.renderer.setAttribute('animated', '');
    } else {
      getView(bookKey)?.renderer.removeAttribute('animated');
    }
  };

  const saveReduceMotion = (next: boolean) => {
    setReduceMotion(next);
    applyReduceMotion(next);
    void saveSysSettings(envConfig, 'reduceMotion', next);
    // Reset calls this from the first render, so read the setting as it is now.
    applyAnimated(getViewSettings(bookKey)?.animated);
    applyTurnAttributes();
  };

  useSaveOnChange(isDisableSwipe, () => {
    saveViewSettings(envConfig, bookKey, 'disableSwipe', isDisableSwipe, false, false);
    applyTurnAttributes();
  });

  useSaveOnChange(disablePullDownToBookmark, () => {
    saveViewSettings(
      envConfig,
      bookKey,
      'disablePullDownToBookmark',
      disablePullDownToBookmark,
      false,
      false,
    );
  });

  useSaveOnChange(isDisableDoubleClick, () => {
    saveViewSettings(envConfig, bookKey, 'disableDoubleClick', isDisableDoubleClick, false, false);
  });

  useSaveOnChange(fullscreenClickArea, () => {
    saveViewSettings(envConfig, bookKey, 'fullscreenClickArea', fullscreenClickArea, false, false);
  });

  useSaveOnChange(swapClickArea, () => {
    saveViewSettings(envConfig, bookKey, 'swapClickArea', swapClickArea, false, false);
  });

  useSaveOnChange(animated, () => {
    saveViewSettings(envConfig, bookKey, 'animated', animated, false, false);
    // Mesh-curl eligibility depends on `animated`.
    applyTurnAttributes();
  });

  useEffect(() => {
    applyAnimated();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [animated]);

  useSaveOnChange(pageTurnStyle, () => {
    saveViewSettings(envConfig, bookKey, 'pageTurnStyle', pageTurnStyle, false, false);
    applyTurnAttributes();
  });

  useSaveOnChange(alwaysShowStatusBar, () => {
    saveSysSettings(envConfig, 'alwaysShowStatusBar', alwaysShowStatusBar);
  });

  useSaveOnChange(autoScreenBrightness, () => {
    saveSysSettings(envConfig, 'autoScreenBrightness', autoScreenBrightness);
  });

  useSaveOnChange(swipeBrightnessGesture, () => {
    saveSysSettings(envConfig, 'swipeBrightnessGesture', swipeBrightnessGesture);
  });

  useSaveOnChange(screenWakeLock, () => {
    saveSysSettings(envConfig, 'screenWakeLock', screenWakeLock);
  });

  useSaveOnChange(allowScript, () => {
    saveViewSettings(envConfig, bookKey, 'allowScript', allowScript, true, false).then(() => {
      recreateViewer(envConfig, bookKey);
    });
  });

  useSaveOnChange(enableAnnotationQuickActions, () => {
    saveViewSettings(
      envConfig,
      bookKey,
      'enableAnnotationQuickActions',
      enableAnnotationQuickActions,
      false,
      false,
    );
  });

  useSaveOnChange(keepSelectionAfterLookup, () => {
    saveViewSettings(
      envConfig,
      bookKey,
      'keepSelectionAfterLookup',
      keepSelectionAfterLookup,
      false,
      false,
    );
  });

  useSaveOnChange(copyToNotebook, () => {
    saveViewSettings(envConfig, bookKey, 'copyToNotebook', copyToNotebook, false, false);
  });

  const getQuickActionOptions = () => {
    return [
      {
        value: '',
        label: _('None'),
      },
      ...annotationToolQuickActions
        .filter((button) => button.type !== 'share' || canShare)
        .map((button) => ({
          value: button.type,
          label: _(button.label),
        })),
    ];
  };

  // Set for this book only: comics and novels want different gestures (#7145).
  const handleSelectImageViewerGesture = (event: React.ChangeEvent<HTMLSelectElement>) => {
    const gesture = event.target.value as ImageViewerGesture;
    setImageViewerGesture(gesture);
    saveViewSettings(envConfig, bookKey, 'imageViewerGesture', gesture, false, false);
  };

  const handleSelectAnnotationQuickAction = (event: React.ChangeEvent<HTMLSelectElement>) => {
    const action = event.target.value as typeof annotationQuickAction;
    setAnnotationQuickAction(action);
    saveViewSettings(envConfig, bookKey, 'annotationQuickAction', action, false, true);
  };

  if (showToolbarCustomizer) {
    return (
      <AnnotationToolbarCustomizer
        bookKey={bookKey}
        onBack={() => setShowToolbarCustomizer(false)}
      />
    );
  }

  return (
    <div className='my-4 w-full space-y-6'>
      <BoxedList title={_('Scroll')} data-setting-id='settings.control.scrolledMode'>
        <SettingsSwitchRow
          label={_('Scrolled Mode')}
          checked={isScrolledMode}
          onChange={() => setScrolledMode(!isScrolledMode)}
        />
        <SettingsSwitchRow
          label={_('Single Section Scroll')}
          checked={noContinuousScroll}
          disabled={!viewSettings.scrolled}
          onChange={() => setNoContinuousScroll(!noContinuousScroll)}
          data-setting-id='settings.control.scroll.noContinuousScroll'
        />
        {bookData?.isFixedLayout && (
          <NumberInput
            label={_('Overlap Pixels')}
            value={scrollingOverlap}
            onChange={setScrollingOverlap}
            disabled={!viewSettings.scrolled}
            min={0}
            max={200}
            step={10}
            data-setting-id='settings.control.overlapPixels'
          />
        )}
        <SettingsSwitchRow
          label={_('Hide Scrollbar')}
          checked={hideScrollbar}
          disabled={!viewSettings.scrolled}
          onChange={() => setHideScrollbar(!hideScrollbar)}
          data-setting-id='settings.control.scroll.hideScrollbar'
        />
      </BoxedList>

      <BoxedList title={_('Pagination')} data-setting-id='settings.control.clickToPaginate'>
        <SettingsSwitchRow
          label={appService?.isMobileApp ? _('Tap to Paginate') : _('Click to Paginate')}
          checked={!isDisableClick}
          onChange={() => setIsDisableClick(!isDisableClick)}
        />
        <SettingsSwitchRow
          label={_('Swipe to Paginate')}
          checked={!isDisableSwipe}
          onChange={() => setIsDisableSwipe(!isDisableSwipe)}
          data-setting-id='settings.control.swipeToPaginate'
        />
        <SettingsSwitchRow
          label={appService?.isMobileApp ? _('Tap Both Sides') : _('Click Both Sides')}
          checked={fullscreenClickArea}
          disabled={isDisableClick}
          onChange={() => setFullscreenClickArea(!fullscreenClickArea)}
          data-setting-id='settings.control.clickBothSides'
        />
        <SettingsSwitchRow
          label={appService?.isMobileApp ? _('Swap Tap Sides') : _('Swap Click Sides')}
          checked={swapClickArea}
          disabled={isDisableClick || fullscreenClickArea}
          onChange={() => setSwapClickArea(!swapClickArea)}
          data-setting-id='settings.control.swapClickSides'
        />
        <SettingsSwitchRow
          label={appService?.isMobileApp ? _('Disable Double Tap') : _('Disable Double Click')}
          checked={isDisableDoubleClick}
          onChange={() => setIsDisableDoubleClick(!isDisableDoubleClick)}
          data-setting-id='settings.control.disableDoubleClick'
        />
        {bookData && (
          <SettingsRow
            label={_('Open Images')}
            data-setting-id='settings.control.imageViewerGesture'
          >
            <SettingsSelect
              value={imageViewerGesture}
              onChange={handleSelectImageViewerGesture}
              ariaLabel={_('Open Images')}
              options={[
                { value: 'tap', label: appService?.isMobileApp ? _('Tap') : _('Click') },
                { value: 'longPress', label: _('Long Press') },
              ]}
            />
          </SettingsRow>
        )}
        <SettingsSwitchRow
          label={_('Show Page Navigation Buttons')}
          checked={showPaginationButtons}
          onChange={() => setShowPaginationButtons(!showPaginationButtons)}
          data-setting-id='settings.control.showPaginationButtons'
        />
        <SettingsSwitchRow
          label={_('Stable Page Numbers')}
          description={_('Turn off to count pages by the screens of this device')}
          checked={stablePageNumbers}
          onChange={() => setStablePageNumbers(!stablePageNumbers)}
          data-setting-id='settings.control.stablePageNumbers'
        />
      </BoxedList>

      <PageTurnerSettings
        bookKey={bookKey}
        onRegisterReset={(fn) => {
          pageTurnerResetRef.current = fn;
        }}
      />

      <BoxedList
        title={_('Annotation Tools')}
        data-setting-id='settings.control.enableQuickActions'
      >
        <SettingsSwitchRow
          label={_('Pull-Down to Bookmark')}
          checked={!disablePullDownToBookmark}
          onChange={() => setDisablePullDownToBookmark(!disablePullDownToBookmark)}
          data-setting-id='settings.control.disablePullDownToBookmark'
        />
        <SettingsSwitchRow
          label={_('Enable Quick Actions')}
          checked={enableAnnotationQuickActions}
          onChange={() => setEnableAnnotationQuickActions(!enableAnnotationQuickActions)}
        />
        <SettingsRow label={_('Quick Action')} data-setting-id='settings.control.quickAction'>
          <SettingsSelect
            value={annotationQuickAction || ''}
            onChange={handleSelectAnnotationQuickAction}
            ariaLabel={_('Quick Action')}
            options={getQuickActionOptions()}
            disabled={!enableAnnotationQuickActions}
          />
        </SettingsRow>
        {annotationQuickAction === 'dictionary' && (
          <SettingsSwitchRow
            label={_('Keep Text Selected After Lookup')}
            checked={keepSelectionAfterLookup}
            disabled={!enableAnnotationQuickActions}
            onChange={() => setKeepSelectionAfterLookup(!keepSelectionAfterLookup)}
            data-setting-id='settings.control.keepSelectionAfterLookup'
          />
        )}
        <SettingsSwitchRow
          label={_('Copy to Notebook')}
          checked={copyToNotebook}
          onChange={() => setCopyToNotebook(!copyToNotebook)}
          data-setting-id='settings.control.copyToNotebook'
        />
        <NavigationRow
          title={_('Customize Toolbar')}
          onClick={() => setShowToolbarCustomizer(true)}
          data-setting-id='settings.control.customizeToolbar'
        />
      </BoxedList>

      <BoxedList title={_('Animation')} data-setting-id='settings.control.pagingAnimation'>
        <SettingsSwitchRow
          label={_('Paging Animation')}
          checked={animated}
          onChange={() => setAnimated(!animated)}
        />
        <SettingsRow label={_('Animation Style')} data-setting-id='settings.control.pageTurnStyle'>
          <SettingsSelect
            // A synced slide/curl setting from another device still reads as
            // push here when this engine cannot animate it.
            value={
              turnStyleOptions.some((opt) => opt.value === shownTurnStyle) ? shownTurnStyle : 'push'
            }
            onChange={(e) => setPageTurnStyle(e.target.value as PageTurnStyle)}
            ariaLabel={_('Animation Style')}
            options={turnStyleOptions}
            disabled={!animated || reduceMotion}
          />
        </SettingsRow>
        <SettingsSwitchRow
          label={_('Reduce Motion')}
          description={_('No slides, page curls or scaling.')}
          checked={reduceMotion}
          onChange={() => saveReduceMotion(!reduceMotion)}
          data-setting-id='settings.control.reduceMotion'
        />
      </BoxedList>

      <BoxedList title={_('Device')} data-setting-id='settings.control.device'>
        {appService?.isMobileApp && (
          <SettingsSwitchRow
            label={_('Always Show Status Bar')}
            checked={alwaysShowStatusBar}
            onChange={() => setAlwaysShowStatusBar(!alwaysShowStatusBar)}
            data-setting-id='settings.control.alwaysShowStatusBar'
          />
        )}
        {appService?.isMobileApp && (
          <SettingsSwitchRow
            label={_('System Screen Brightness')}
            checked={autoScreenBrightness}
            onChange={() => setAutoScreenBrightness(!autoScreenBrightness)}
          />
        )}
        {appService?.hasScreenBrightness && (
          <SettingsSwitchRow
            label={_('Swipe for Brightness')}
            description={_('Slide along the left edge')}
            checked={swipeBrightnessGesture}
            onChange={() => setSwipeBrightnessGesture(!swipeBrightnessGesture)}
            data-setting-id='settings.control.swipeBrightnessGesture'
          />
        )}
        <SettingsSwitchRow
          label={_('Keep Screen Awake')}
          description={_('Only while reading')}
          checked={screenWakeLock}
          onChange={() => setScreenWakeLock(!screenWakeLock)}
          data-setting-id='settings.control.screenWakeLock'
        />
      </BoxedList>

      <BoxedList title={_('Security')} data-setting-id='settings.control.allowJavascript'>
        <SettingsSwitchRow
          label={_('Allow JavaScript')}
          description={_('Enable only if you trust the file.')}
          checked={allowScript}
          disabled={bookData?.book?.format !== 'EPUB'}
          onChange={() => setAllowScript(!allowScript)}
        />
      </BoxedList>
    </div>
  );
};

export default ControlPanel;
