/** "src/app.ts:42:7" or "src/app.ts#L42" names the file src/app.ts. */
export const stripLocation = (text: string) =>
  text.replace(/(?::\d+){1,2}$|#L\d+(?:-L?\d+)?$/, '');

/**
 * Whether text could be a file path: one word with a slash or a file extension, and not a URL.
 * Only a guess; the file is looked up before it is shown as openable.
 */
export function looksLikePath(text: string): boolean {
  const path = stripLocation(text.trim());
  if (
    !path ||
    path.length > 1024 ||
    /[\s`'"<>|*?]/.test(path) ||
    /^[a-z][\w+.-]*:\/\//i.test(path)
  )
    return false;

  return path.includes('/') || /\.[A-Za-z][A-Za-z0-9]{0,7}$/.test(path);
}

/** A local path from a link's href, or null for web and mail links. */
export function hrefPath(href: string | undefined): string | null {
  if (!href || href.startsWith('#')) return null;

  if (href.startsWith('file://')) {
    try {
      return decodeURIComponent(new URL(href).pathname);
    } catch {
      return null;
    }
  }

  if (/^[a-z][\w+.-]*:/i.test(href)) return null;

  try {
    return decodeURIComponent(href);
  } catch {
    return href;
  }
}

/** Label for revealing a file or folder in the platform's file manager. */
export function revealLabel(platform?: string): string {
  if (platform === 'darwin') return 'Reveal in Finder';
  if (platform === 'win32') return 'Show in Explorer';

  return 'Show in folder';
}
