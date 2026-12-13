import {
  CopyIcon,
  ExternalLinkIcon,
  FolderTreeIcon,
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

import {revealLabel, stripLocation} from './file-paths';

/**
 * A file the agent mentioned. Once it's found in the open project it becomes a button with a menu to open it as an
 * artifact in its own tab, in the browser, show it in Finder or open it in its default app; until then, or when it isn't there, `fallback` is shown.
 */
export function FileLink({
  path,
  fallbackPaths,
  fallback,
  children,
  className,
}: {
  /** The path as the agent wrote it, possibly with a line number. */
  path: string;
  /** Additional candidate paths to try if `path` isn't found (e.g. folder-root fallback for Markdown links). */
  fallbackPaths?: string[];
  fallback: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  const primary = stripLocation(path.trim());
  const extrasKey =
    fallbackPaths?.map(p => stripLocation(p.trim())).join('\0') ?? '';
  const {openFile} = useArtifacts();
  // Opening, revealing and the browser all hand the file to an app on the host's machine.
  const local = localApi();
  const [found, setFound] = useState<{
    target: string;
    folder: string;
    relative: string;
    dir?: boolean;
  } | null>(null);

  useEffect(() => {
    let live = true;
    const candidates = [
      primary,
      ...(extrasKey ? extrasKey.split('\0') : []),
    ].filter(Boolean);

    void (async () => {
      for (const candidate of candidates) {
        const hit = await host.findFile(candidate).catch(() => null);
        if (!live) return;

        if (hit) {
          setFound({...hit, target: candidate});

          return;
        }
      }

      if (live) setFound(null);
    })();

    return () => {
      live = false;
    };
  }, [primary, extrasKey]);

  if (!found) return <>{fallback}</>;

  const open = (action: 'reveal' | 'browser' | 'default') =>
    void local
      ?.openFile(found.target, action)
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
            <DropdownMenuItem onClick={() => openFile(found.target)}>
              {found.dir ? <FolderTreeIcon /> : <PanelTopIcon />}
              {found.dir ? 'Show in Files' : 'Open as artifact'}
            </DropdownMenuItem>
          )}
          {local && (
            <>
              {!found.dir && (
                <DropdownMenuItem onClick={() => open('browser')}>
                  <GlobeIcon />
                  Open in browser
                </DropdownMenuItem>
              )}
              <DropdownMenuItem onClick={() => open('reveal')}>
                <FolderIcon />
                {revealLabel(host.platform)}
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
