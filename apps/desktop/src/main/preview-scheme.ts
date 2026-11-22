import {join} from 'node:path';

import {previewHandler} from '@n8n-loop/host';
import {PREVIEW_SCHEME} from '@n8n-loop/protocol/host-api/preview';
import {protocol} from 'electron';

import {pageThumbnail} from './preview-thumbs';

/** Before the app is ready: lets previews load as their own origins, apart from the app's page. */
export function registerPreviewScheme(): void {
  protocol.registerSchemesAsPrivileged([
    {
      scheme: PREVIEW_SCHEME,
      privileges: {
        standard: true,
        secure: true,
        supportFetchAPI: true,
        corsEnabled: true,
        // Video and audio play from it, seeking with byte ranges.
        stream: true,
      },
    },
  ]);
}

/** Serves saved previews, attachments and pending pages on the preview scheme, with thumbnails from a hidden window. */
export function handlePreviews(
  threadDir: (threadId: string) => string,
  stageDir: () => string | undefined,
): void {
  // An installed app has the design kit's files beside it (electron-builder's extraResources); a dev build reads
  // them from the packages instead.
  const kitDir = process.resourcesPath
    ? join(process.resourcesPath, 'kit')
    : undefined;

  protocol.handle(
    PREVIEW_SCHEME,
    previewHandler(threadDir, pageThumbnail, kitDir, stageDir),
  );
}
