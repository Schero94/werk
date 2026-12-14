import {Maximize2Icon} from 'lucide-react';

import {type Edge, WithSplitMenu} from '@/features/panes';

import type {ArtifactVersion} from './model';
import {ArtifactIcon, IconButton, KindTag} from './parts';

/** A code guide in the transcript, laid out like the page cards: a header, then its summary where they show thumbnails. */
export function CodeGuideCard({
  version,
  replacedBy,
  onOpen,
  onSplit,
}: {
  version: Extract<ArtifactVersion, {kind: 'code-guide'}>;
  replacedBy?: number;
  onOpen: () => void;
  onSplit?: (edge: Edge) => void;
}) {
  const references = version.guide.references.length;

  if (replacedBy)
    return (
      <WithSplitMenu openLabel="Open in tab" onOpen={onOpen} onSplit={onSplit}>
        <button
          type="button"
          onClick={onOpen}
          className="flex w-full cursor-pointer items-center gap-2.5 rounded-[12px] border border-hairline-soft px-3 py-2 text-left transition-colors hover:bg-floor-hover"
        >
          <ArtifactIcon kind="code-guide" className="text-muted-ink" />
          <span className="min-w-0 truncate type-small text-ink">
            {version.title}
          </span>
          <span className="shrink-0 type-caption text-muted-ink">
            v{version.n} · replaced by v{replacedBy}
          </span>
        </button>
      </WithSplitMenu>
    );

  return (
    <WithSplitMenu openLabel="Open in tab" onOpen={onOpen} onSplit={onSplit}>
      <div className="w-full max-w-xl rounded-[16px] border border-hairline bg-surface-card">
        <div className="flex items-center gap-2 px-3.5 pt-2.5 pb-2">
          <ArtifactIcon kind="code-guide" className="text-muted-ink" />
          <span className="min-w-0 truncate type-small font-medium text-ink">
            {version.title}
          </span>
          <KindTag kind="code-guide" />
          {version.n > 1 && (
            <span className="shrink-0 rounded-full bg-surface px-1.5 type-caption leading-5 text-muted-ink">
              v{version.n}
            </span>
          )}
          <span className="flex-1" />
          <IconButton label="Open in a tab" onClick={onOpen}>
            <Maximize2Icon size={12} />
          </IconButton>
        </div>
        <div className="px-2.5 pb-2.5">
          <button
            type="button"
            onClick={onOpen}
            className="block w-full cursor-pointer rounded-[8px] border border-hairline-soft bg-surface px-3 py-2.5 text-left transition-shadow hover:shadow-(--shadow-md)"
          >
            {version.guide.summary && (
              <span className="mb-2 line-clamp-4 type-small text-body">
                {version.guide.summary}
              </span>
            )}
            <span className="block type-caption text-muted-ink">
              {references} {references === 1 ? 'reference' : 'references'}
            </span>
          </button>
        </div>
      </div>
    </WithSplitMenu>
  );
}
