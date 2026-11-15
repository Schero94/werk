import type {ImportedFrom} from '@n8n-loop/protocol/host-api/thread-bundle';
import type {AppSettings} from '@n8n-loop/protocol/host-api/types';
import {FileInputIcon, XIcon} from 'lucide-react';
import {Fragment, useState} from 'react';

import {Button} from '@/components/ui/button';
import {relativeTime} from '@/lib/relative-time';
import {cn} from '@/lib/utils';

import {compareSettings, exporterApp, repoLine, windowLine} from './compare';
import {NoteQuote} from './parts';

const hiddenKey = (threadId: string) => `imported-banner-hidden:${threadId}`;

/**
 * Tops an imported thread: where it came from, the exporter's note, and their settings next to the ones new turns run
 * with here. Hiding it is remembered per thread.
 */
export function ImportedBanner({
  threadId,
  imported,
  settings,
  modelId,
}: {
  threadId: string;
  imported: ImportedFrom;
  settings: AppSettings | null | undefined;
  modelId: string | null | undefined;
}) {
  const [hidden, setHidden] = useState(
    () => localStorage.getItem(hiddenKey(threadId)) === '1',
  );

  if (hidden) return null;

  const {runtime} = imported;
  const ago = relativeTime(imported.exportedAt);
  const facts = [
    exporterApp(imported.app),
    ...imported.repos.map(repoLine).filter(Boolean),
    runtime && windowLine(runtime),
  ].filter(Boolean);

  const diffs =
    runtime && settings && compareSettings(runtime, settings, modelId);

  return (
    <div
      data-imported-banner
      className="relative grid gap-2.5 rounded-(--radius-card) border border-hairline-soft bg-surface-card px-3.5 py-3 type-small"
    >
      <Button
        variant="ghost"
        size="icon-xs"
        className="absolute top-2 right-2 text-muted-soft"
        aria-label="Hide"
        onClick={() => {
          localStorage.setItem(hiddenKey(threadId), '1');
          setHidden(true);
        }}
      >
        <XIcon />
      </Button>
      <div className="flex items-start gap-2 pr-6">
        <FileInputIcon size={14} className="mt-0.5 shrink-0 text-muted-ink" />
        <div className="grid gap-0.5">
          <div className="text-ink">
            Imported · exported {ago === 'now' ? 'just now' : `${ago} ago`}
          </div>
          <div className="type-caption text-muted-soft">
            {facts.join(' · ')}
          </div>
        </div>
      </div>
      {imported.note && (
        <NoteQuote note={imported.note} className="ml-[22px]" />
      )}
      {diffs && (
        <div className="ml-[22px] grid grid-cols-[90px_1fr_1fr] gap-x-3 gap-y-0.5 type-caption">
          <span />
          <span className="text-muted-soft">Theirs</span>
          <span className="text-muted-soft">New turns here</span>
          {diffs.map(d => (
            <Fragment key={d.name}>
              <span className="text-muted-ink">{d.name}</span>
              <span className="text-ink">{d.theirs}</span>
              <span className={cn(d.same ? 'text-ink' : 'text-attention-ink')}>
                {d.ours}
              </span>
            </Fragment>
          ))}
        </div>
      )}
      <div className="ml-[22px] type-caption text-muted-soft">
        The first {imported.turns === 1 ? 'turn' : `${imported.turns} turns`}{' '}
        ran on their computer
        {imported.noContext
          ? '.'
          : '; the Context page shows them as they were sent.'}
      </div>
    </div>
  );
}
