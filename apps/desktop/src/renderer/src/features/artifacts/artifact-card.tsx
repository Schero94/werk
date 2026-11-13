import {
  DESKTOP_HEIGHT,
  DESKTOP_WIDTH,
  previewThumbUrl,
} from '@n8n-loop/protocol/host-api/preview';
import {cn} from 'cn';
import {Maximize2Icon} from 'lucide-react';

import {CodeGuideCard} from './code-guide-card';
import {useArtifacts} from './context';
import {latest} from './model';
import {
  ArtifactIcon,
  choiceText,
  IconButton,
  KindTag,
  pillClass,
  Thumb,
} from './parts';

/** How tall a page's thumbnail is in the transcript, when it has siblings and when it's the only one. */
const THUMB_HEIGHT = 130;
const THUMB_HEIGHT_ALONE = 200;

/**
 * An artifact in the transcript: each page of one version as a thumbnail that opens it in its tab. Once a newer
 * version is shown, this one shrinks to a line that still opens it.
 */
export function ArtifactCard({callId}: {callId: string}) {
  const {threadId, artifacts, onDraft, open} = useArtifacts();
  if (!threadId) return null;
  const group = artifacts.groupOf.get(callId);
  const artifact = group ? artifacts.byGroup.get(group) : undefined;
  const v = artifact?.versions.find(x => x.callId === callId);
  if (!group || !artifact || !v) return null;
  const newest = latest(artifact);
  const count = artifact.versions.length;
  const several = v.pages.length > 1;
  // The newest version's card opens the tab following new versions; an older one's pins it.
  const show = (page: number) =>
    open({group, n: v === newest ? null : v.n, page});

  if (v.kind === 'code-guide')
    return (
      <CodeGuideCard
        version={v}
        replacedBy={v !== newest ? newest.n : undefined}
        onOpen={() => show(0)}
      />
    );

  if (v !== newest)
    return (
      <button
        type="button"
        onClick={() => show(0)}
        className="flex w-full cursor-pointer items-center gap-2.5 rounded-[12px] border border-hairline-soft px-3 py-2 text-left transition-colors hover:bg-surface-card"
      >
        <ArtifactIcon kind={v.kind} className="text-muted-ink" />
        <span className="min-w-0 truncate type-small text-ink">{v.title}</span>
        <span className="shrink-0 type-caption text-muted-ink">
          v{v.n}
          {several ? ` · ${v.pages.length} versions` : ''} · replaced by v
          {newest.n}
        </span>
        <span className="flex-1" />
        <span className="flex shrink-0 gap-1">
          {v.pages.map(page => (
            <img
              key={page.file}
              src={previewThumbUrl(threadId, v.callId, page)}
              alt=""
              className="h-5 rounded-[3px] border border-hairline-soft bg-surface-soft"
              style={{
                aspectRatio: `${page.width ?? DESKTOP_WIDTH} / ${DESKTOP_HEIGHT}`,
              }}
            />
          ))}
        </span>
      </button>
    );

  return (
    // As wide as its thumbnails, not the whole transcript; the header doesn't widen it.
    <div className="w-fit max-w-full min-w-72 rounded-[16px] border border-hairline bg-surface-card">
      <div className="flex w-0 min-w-full items-center gap-2 px-3.5 pt-2.5 pb-2">
        <ArtifactIcon kind={v.kind} className="text-muted-ink" />
        <span className="min-w-0 truncate type-small font-medium text-ink">
          {v.title}
        </span>
        <KindTag kind={v.kind} />
        {count > 1 && (
          <span className="shrink-0 rounded-full bg-surface px-1.5 type-caption leading-5 text-muted-ink">
            v{v.n}
          </span>
        )}
        <span className="flex-1" />
        <IconButton label="Open in a tab" onClick={() => show(0)}>
          <Maximize2Icon size={12} />
        </IconButton>
      </div>
      <div className="flex gap-2 overflow-x-auto px-2.5 pb-2.5">
        {v.pages.map((page, i) => (
          <div
            key={page.file}
            className="group/page flex shrink-0 flex-col gap-1.5"
            // Sized by height, so a narrow page stays a narrow card instead of a tall one.
            style={{
              width:
                (several ? THUMB_HEIGHT : THUMB_HEIGHT_ALONE) *
                ((page.width ?? DESKTOP_WIDTH) / DESKTOP_HEIGHT),
            }}
          >
            <button
              type="button"
              aria-label={`Open ${page.label}`}
              onClick={() => show(i)}
              className="block cursor-zoom-in rounded-[8px] transition-shadow hover:shadow-(--shadow-md)"
            >
              <Thumb
                src={previewThumbUrl(threadId, v.callId, page)}
                label={page.label}
                width={page.width}
              />
            </button>
            {several && (
              <div className="flex h-5 items-center gap-1 px-0.5">
                <span className="min-w-0 flex-1 truncate type-caption text-muted-ink">
                  {page.label}
                </span>
                {onDraft && (
                  <button
                    type="button"
                    onClick={() => onDraft(choiceText(page, v, count))}
                    className={cn(
                      pillClass,
                      'opacity-0 transition-opacity group-hover/page:opacity-100 focus-visible:opacity-100',
                    )}
                  >
                    Choose
                  </button>
                )}
              </div>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}
