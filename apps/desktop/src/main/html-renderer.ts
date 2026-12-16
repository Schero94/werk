import type {HtmlToPngOptions, HtmlToPngRenderer} from '@n8n-loop/host';
import {BrowserWindow, session} from 'electron';

const DEFAULT_WIDTH = 960;
const MIN_HEIGHT = 120;
const DEFAULT_MAX_HEIGHT = 2400;
const RENDER_TIMEOUT_MS = 12_000;
const SETTLE_MS = 250;

// Apply before any untrusted markup, including resource hints and nested documents.
const STATIC_HEADER = `<!doctype html>
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:; base-uri 'none'; form-action 'none'">
<meta http-equiv="x-dns-prefetch-control" content="off">`;

let queue: Promise<unknown> = Promise.resolve();

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new Error(`HTML render timed out after ${ms}ms`)),
      ms,
    );

    promise.then(
      val => {
        clearTimeout(timer);
        resolve(val);
      },
      err => {
        clearTimeout(timer);
        reject(err);
      },
    );
  });
}

async function renderOnce(
  html: string,
  options?: HtmlToPngOptions,
): Promise<Buffer | null> {
  const width = Math.max(320, Math.min(1600, options?.width ?? DEFAULT_WIDTH));
  const maxHeight = Math.max(
    MIN_HEIGHT,
    Math.min(4000, options?.maxHeight ?? DEFAULT_MAX_HEIGHT),
  );

  let win: BrowserWindow | undefined;

  try {
    // Render model-produced HTML without the desktop session's cookies, network, or local files.
    const isolated = session.fromPartition('telegram-html-renderer');
    isolated.enableNetworkEmulation({offline: true});
    isolated.setPermissionCheckHandler(() => false);
    isolated.setPermissionRequestHandler((_contents, _permission, callback) =>
      callback(false),
    );

    isolated.webRequest.onBeforeRequest(({url}, callback) => {
      callback({cancel: !url.startsWith('data:')});
    });

    win = new BrowserWindow({
      show: false,
      width,
      height: MIN_HEIGHT,
      useContentSize: true,
      enableLargerThanScreen: true,
      backgroundColor: '#ffffff',
      webPreferences: {
        session: isolated,
        offscreen: true,
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        javascript: false,
      },
    });

    const pageUrl = `data:text/html;charset=utf-8;base64,${Buffer.from(STATIC_HEADER + html).toString('base64')}`;
    win.webContents.setWindowOpenHandler(() => ({action: 'deny'}));
    win.webContents.on('will-navigate', e => e.preventDefault());

    await withTimeout(win.loadURL(pageUrl), RENDER_TIMEOUT_MS);

    // Wait briefly for web fonts and inline SVG/diagram layout to settle.
    await new Promise(r => setTimeout(r, SETTLE_MS));

    // Measure through Chromium without enabling JavaScript in model-generated pages.
    const debuggerApi = win.webContents.debugger;
    debuggerApi.attach();
    const {cssContentSize} = await withTimeout(
      debuggerApi.sendCommand('Page.getLayoutMetrics'),
      RENDER_TIMEOUT_MS,
    );

    debuggerApi.detach();
    const height = Math.max(
      MIN_HEIGHT,
      Math.min(maxHeight, Math.ceil(cssContentSize.height)),
    );

    win.setContentSize(width, height);
    await new Promise(r => setTimeout(r, 120));

    const image = await withTimeout(
      win.webContents.capturePage(),
      RENDER_TIMEOUT_MS,
    );

    const png = image.toPNG();

    return png.byteLength > 0 ? png : null;
  } catch {
    return null;
  } finally {
    if (win && !win.isDestroyed()) win.destroy();
  }
}

/**
 * Renders standalone HTML to a PNG image via a hidden offscreen Electron `BrowserWindow`.
 * Serialized through a queue so concurrent renders do not pile up offscreen windows.
 */
export const renderHtmlToPng: HtmlToPngRenderer = (html, options) => {
  const job = queue.then(() => renderOnce(html, options));
  queue = job.catch(() => {});

  return job;
};
