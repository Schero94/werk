import {ChevronRightIcon} from 'lucide-react';

import type {ArtifactVersion} from './model';
import {ArtifactIcon, KindTag} from './parts';

export function CodeGuideCard({
  version,
  replacedBy,
  onOpen,
}: {
  version: Extract<ArtifactVersion, {kind: 'code-guide'}>;
  replacedBy?: number;
  onOpen: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onOpen}
      className="w-full max-w-xl cursor-pointer rounded-[12px] border border-hairline bg-surface-card p-3 text-left transition-colors hover:bg-surface-soft"
    >
      <span className="flex items-center gap-2.5">
        <ArtifactIcon kind="code-guide" className="text-muted-ink" />
        <span className="min-w-0 flex-1 truncate type-small font-medium text-ink">
          {version.title}
        </span>
        <KindTag kind="code-guide" />
        <ChevronRightIcon size={14} className="shrink-0 text-muted-ink" />
      </span>
      {replacedBy ? (
        <span className="mt-2 block type-caption text-muted-ink">
          v{version.n} · replaced by v{replacedBy}
        </span>
      ) : (
        <>
          {version.guide.summary && (
            <span className="mt-2 block type-small text-body">
              {version.guide.summary}
            </span>
          )}
          <span className="mt-3 flex flex-wrap gap-x-4 gap-y-1 type-caption text-muted-ink">
            <span>
              {version.guide.references.length} references · saved source
            </span>
            {version.n > 1 && <span>v{version.n}</span>}
          </span>
        </>
      )}
    </button>
  );
}
