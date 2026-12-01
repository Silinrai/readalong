export interface ReadalongRuntimeConfig {
  fontBaseUrl?: string;
}

declare global {
  interface Window {
    __READALONG_RUNTIME_CONFIG?: ReadalongRuntimeConfig;
  }
}

// Where /runtime-config.js saves the config it sets, for the next page load.
export const RUNTIME_CONFIG_STORAGE_KEY = 'readalong-runtime-config';

// On a cached page load a web build's chunks can run before /runtime-config.js,
// and modules such as styles/fonts.ts read the config as they load. Until the
// script has run, use the config the last load saved, not the build's defaults
// (Readalong Cloud).
const getSavedRuntimeConfig = (): ReadalongRuntimeConfig | undefined => {
  if (process.env['NEXT_PUBLIC_APP_PLATFORM'] !== 'web') return undefined;
  try {
    const saved = localStorage.getItem(RUNTIME_CONFIG_STORAGE_KEY);
    return saved ? JSON.parse(saved) : undefined;
  } catch {
    return undefined;
  }
};

export const getRuntimeConfig = () =>
  typeof window === 'undefined'
    ? undefined
    : (window.__READALONG_RUNTIME_CONFIG ?? getSavedRuntimeConfig());

export const getServerRuntimeConfig = (): ReadalongRuntimeConfig => ({
  // Base URL of the directory holding the self-hosted CJK webfont bundles.
  // Readalong's own CDN only answers CORS for readalong.invalid origins, so a
  // self-hosted deployment on a custom domain has to serve them itself (#5550).
  // `||` not `??`: compose passes the variable through even when it is unset,
  // and an empty string would build root-relative font URLs.
  fontBaseUrl:
    process.env['FONT_BASE_URL'] || process.env['NEXT_PUBLIC_FONT_BASE_URL'] || undefined,
});
