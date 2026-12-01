import { isWebAppPlatform } from '@/services/environment';
import type { AppService } from '@/types/system';
import { tauriDownload, webDownload, type ProgressHandler } from '@/utils/transfer';

type DownloadFileParams = {
  appService: AppService;
  dst: string;
  url: string;
  headers?: Record<string, string>;
  singleThreaded?: boolean;
  skipSslVerification?: boolean;
  onProgress?: ProgressHandler;
};

/** Download `url` to the file at `dst`, returning the response headers. */
export const downloadFile = async ({
  appService,
  dst,
  url,
  headers,
  singleThreaded,
  skipSslVerification,
  onProgress,
}: DownloadFileParams) => {
  try {
    if (isWebAppPlatform()) {
      const { headers: responseHeaders, blob } = await webDownload(url, onProgress, headers);
      await appService.writeFile(dst, 'None', await blob.arrayBuffer());
      return responseHeaders;
    }
    return await tauriDownload(
      url,
      dst,
      onProgress,
      headers,
      undefined,
      singleThreaded,
      skipSslVerification,
    );
  } catch (error) {
    console.error(`File '${dst}' download failed:`, error);
    throw error;
  }
};
