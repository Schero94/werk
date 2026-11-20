import {
  CopyIcon,
  ExternalLinkIcon,
  GlobeIcon,
  PanelTopIcon,
} from 'lucide-react';
import {type ReactNode, useEffect, useState} from 'react';

import {FolderIcon} from '@/components/icons';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import {useArtifacts} from '@/features/artifacts/context';
import {host, local as localApi} from '@/lib/host';
import {cn} from '@/lib/utils';

/** "src/app.ts:42:7" or "src/app.ts#L42" names the file src/app.ts. */
const stripLocation = (text: string) =>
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

function revealLabel(): string {
  const platform = host.platform;

  return platform === 'darwin'
    ? 'Reveal in Finder'
    : platform === 'win32'
      ? 'Show in Explorer'
      : 'Show in folder';
}

/**
 * A file the agent mentioned. Once it's found in the open project it becomes a button with a menu to open it as an
 * artifact in its own tab, in the browser, show it in Finder or open it in its default app; until then, or when it isn't there, `fallback` is shown.
 */
export function FileLink({
  path,
  fallback,
  children,
  className,
}: {
  /** The path as the agent wrote it, possibly with a line number. */
  path: string;
  fallback: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  const file = stripLocation(path.trim());
  const {openFile} = useArtifacts();
  // Opening, revealing and the browser all hand the file to an app on the host's machine.
  const local = localApi();
  const [found, setFound] = useState<{
    folder: string;
    relative: string;
  } | null>(null);

  useEffect(() => {
    let live = true;
    host.findFile(file).then(
      f => live && setFound(f),
      () => live && setFound(null),
    );

    return () => {
      live = false;
    };
  }, [file]);

  if (!found) return <>{fallback}</>;

  const open = (action: 'reveal' | 'browser' | 'default') =>
    void local
      ?.openFile(file, action)
      .catch((err: Error) => console.error(err.message));

  return (
    <DropdownMenu>
      {/*
        A span, not a <button>: Chromium lays a button out as an inline-block box, so a path longer than the rest of
        the line drops below the sentence as a centred block. A span wraps with the text around it; Base UI still gives
        it the button role, focus and Enter/Space.
      */}
      <DropdownMenuTrigger
        nativeButton={false}
        render={
          <span
            title={`${found.folder}/${found.relative}`}
            className={cn(
              'cursor-pointer wrap-anywhere underline decoration-link-underline/40 decoration-dotted underline-offset-3 hover:decoration-current hover:decoration-solid data-popup-open:decoration-current',
              className,
            )}
          />
        }
      >
        {children}
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-auto min-w-52">
        <DropdownMenuGroup>
          <DropdownMenuLabel className="max-w-80 truncate font-mono">
            {found.relative}
          </DropdownMenuLabel>
          {openFile && (
            <DropdownMenuItem onClick={() => openFile(file)}>
              <PanelTopIcon />
              Open as artifact
            </DropdownMenuItem>
          )}
          {local && (
            <>
              <DropdownMenuItem onClick={() => open('browser')}>
                <GlobeIcon />
                Open in browser
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => open('reveal')}>
                <FolderIcon />
                {revealLabel()}
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => open('default')}>
                <ExternalLinkIcon />
                Open in default app
              </DropdownMenuItem>
            </>
          )}
        </DropdownMenuGroup>
        <DropdownMenuSeparator />
        <DropdownMenuItem
          onClick={() => void navigator.clipboard.writeText(found.relative)}
        >
          <CopyIcon />
          Copy path
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
