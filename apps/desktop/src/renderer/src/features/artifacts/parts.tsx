import {
  ARTIFACT_KIND_LABEL,
  type ArtifactKind,
} from '@n8n-loop/protocol/host-api/artifacts';
import {
  DESKTOP_HEIGHT,
  DESKTOP_WIDTH,
  type PreviewPage,
} from '@n8n-loop/protocol/host-api/preview';
import {cn} from 'cn';
import {
  AppWindowIcon,
  FileCode2Icon,
  FileTextIcon,
  FolderTreeIcon,
  GlobeIcon,
  PresentationIcon,
  SquareTerminalIcon,
} from 'lucide-react';
import {type ReactNode, useState} from 'react';

import {Tooltip, TooltipContent, TooltipTrigger} from '@/components/ui/tooltip';

import type {ArtifactVersion} from './model';

/** A page the agent built, a canvas it drew, a project file the user opened, a browser tab or a command's output. */
export function ArtifactIcon({
  kind,
  size = 14,
  className,
}: {
  kind: ArtifactKind;
  size?: number;
  className?: string;
}) {
  const Icon =
    kind === 'code-guide'
      ? FileCode2Icon
      : kind === 'canvas'
        ? PresentationIcon
        : kind === 'file'
          ? FileTextIcon
          : kind === 'browser'
            ? GlobeIcon
            : kind === 'explorer'
              ? FolderTreeIcon
              : kind === 'command'
                ? SquareTerminalIcon
                : AppWindowIcon;

  return (
    <Icon
      size={size}
      aria-label={ARTIFACT_KIND_LABEL[kind]}
      className={cn('shrink-0', className)}
    />
  );
}

/** The artifact's kind by name, e.g. "Canvas", so users know what they're looking at. */
export function KindTag({
  kind,
  className,
}: {
  kind: ArtifactKind;
  className?: string;
}) {
  return (
    <span
      className={cn(
        'shrink-0 rounded-full border border-hairline-soft px-1.5 type-caption leading-5 text-muted-ink',
        className,
      )}
    >
      {ARTIFACT_KIND_LABEL[kind]}
    </span>
  );
}

export const pillClass =
  'shrink-0 cursor-pointer rounded-full border border-hairline-soft bg-surface px-2 type-caption leading-5 text-ink transition-colors hover:bg-surface-soft';
const iconButtonClass =
  'inline-flex size-6 shrink-0 cursor-pointer items-center justify-center rounded-full text-muted-ink hover:bg-surface-soft hover:text-ink';

export function IconButton({
  label,
  onClick,
  className,
  children,
}: {
  label: string;
  onClick: () => void;
  className?: string;
  children: ReactNode;
}) {
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <button
            type="button"
            aria-label={label}
            className={cn(iconButtonClass, className)}
            onClick={onClick}
          />
        }
      >
        {children}
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  );
}

/** The message Choose puts in the composer. */
export function choiceText(
  page: PreviewPage,
  v: ArtifactVersion,
  versions: number,
): string {
  return `Let's go with "${page.label}" from "${v.title}"${versions > 1 ? ` (v${v.n})` : ''}.`;
}

/** A page as it first renders, captured once; a quiet placeholder while it's made or if it can't be. */
export function Thumb({
  src,
  label,
  width,
  className,
}: {
  src: string;
  label: string;
  width?: number;
  className?: string;
}) {
  const [state, setState] = useState<'loading' | 'ok' | 'failed'>('loading');

  return (
    <div
      className={cn(
        'relative overflow-hidden rounded-[8px] border border-hairline-soft bg-surface',
        className,
      )}
      style={{aspectRatio: `${width ?? DESKTOP_WIDTH} / ${DESKTOP_HEIGHT}`}}
    >
      {state !== 'ok' && (
        <div
          className={cn(
            'absolute inset-0 flex items-center justify-center bg-surface-soft p-2 text-center type-caption text-muted-soft',
            state === 'loading' && 'animate-pulse',
          )}
        >
          {state === 'failed' ? label : null}
        </div>
      )}
      <img
        src={src}
        alt={label}
        draggable={false}
        onLoad={() => setState('ok')}
        onError={() => setState('failed')}
        className={cn(
          'block size-full object-cover object-top-left',
          state !== 'ok' && 'opacity-0',
        )}
      />
    </div>
  );
}
