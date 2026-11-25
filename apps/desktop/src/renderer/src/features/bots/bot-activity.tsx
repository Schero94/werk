import type {Bot, BotActivity, BotPace} from '@n8n-loop/protocol/host-api/bots';
import {BotIcon, CalendarClockIcon, ZapIcon} from 'lucide-react';
import {useEffect, useState} from 'react';

import {FileIcon, TerminalIcon} from '@/components/icons';
import {SettingsCard, SettingsGroupHint} from '@/components/settings-group';
import {Button} from '@/components/ui/button';
import {McpLogo} from '@/features/mcp';
import {formatDuration} from '@/features/transcript/group-items';
import {host} from '@/lib/host';
import {relativeTime} from '@/lib/relative-time';
import {cn} from '@/lib/utils';

const PAGE = 12;

function Mark({entry}: {entry: BotActivity}) {
  if (entry.app) return <McpLogo server={entry.app} size={14} />;
  if (entry.tool === 'message_bot')
    return <BotIcon size={13} className="text-muted-ink" />;

  return entry.tool === 'run_command' ? (
    <TerminalIcon size={13} className="text-muted-ink" />
  ) : (
    <FileIcon size={13} className="text-muted-ink" />
  );
}

/** What a bot did in its conversation, newest first: the apps it used, what it changed, and what it asked first. */
export function BotActivityList({bot}: {bot: Bot}) {
  const [entries, setEntries] = useState<BotActivity[] | null>(null);
  const [pace, setPace] = useState<BotPace | null>(null);
  const [shown, setShown] = useState(PAGE);

  useEffect(() => {
    let live = true;

    const load = () => {
      void host
        .botActivity(bot.id)
        .then(e => live && setEntries(e))
        .catch(() => live && setEntries([]));

      void host
        .botPace(bot.id)
        .then(p => live && setPace(p))
        .catch(() => {});
    };

    load();
    // A turn that ends adds to it; thread events are frequent, so it follows the bot's status instead.
    const off = host.onBotsChanged(load);

    return () => {
      live = false;
      off();
    };
  }, [bot.id]);

  if (!entries) return null;

  return (
    <>
      {pace && (
        <SettingsGroupHint>
          Answers you in about {formatDuration(pace.medianMs)}
          {pace.answers >= 10 &&
            `; 1 in 10 takes over ${formatDuration(pace.slowMs)}`}
          . From its last{' '}
          {pace.answers === 1 ? 'answer' : `${pace.answers} answers`}.
        </SettingsGroupHint>
      )}
      <SettingsCard>
        {entries.length === 0 && (
          <p className="py-4 type-small text-muted-ink">
            Nothing yet. Every app {bot.name} uses, everything it changes and
            everything it asks you first shows up here.
          </p>
        )}
        {entries.slice(0, shown).map(e => (
          <div
            key={e.callId}
            className="flex items-center gap-2.5 py-2.5 [&+&]:border-t [&+&]:border-hairline-soft"
          >
            <span className="flex size-5 shrink-0 items-center justify-center">
              <Mark entry={e} />
            </span>
            <div className="flex min-w-0 flex-1 flex-col">
              <span
                className={cn(
                  'truncate text-[13px]',
                  e.ok ? 'text-ink' : 'text-muted-ink line-through',
                )}
              >
                {e.summary}
              </span>
              <span className="flex items-center gap-1 truncate text-[12px] text-muted-ink">
                {e.by === 'routine' && <CalendarClockIcon size={11} />}
                {e.by === 'trigger' && <ZapIcon size={11} />}
                {e.to
                  ? `Asked ${e.to}`
                  : e.app
                    ? `${e.app} · ${e.tool}`
                    : e.tool}
                {e.from && ` · for ${e.from}`}
                {e.asked &&
                  (e.asked === 'approved'
                    ? ' · you approved'
                    : ' · you refused')}
              </span>
            </div>
            {e.at !== undefined && (
              <span className="shrink-0 text-[12px] text-muted-ink tabular-nums">
                {relativeTime(e.at)}
              </span>
            )}
          </div>
        ))}
        {entries.length > shown && (
          <div className="border-t border-hairline-soft py-2">
            <Button
              variant="ghost"
              size="xs"
              onClick={() => setShown(shown + PAGE)}
            >
              Show more
            </Button>
          </div>
        )}
      </SettingsCard>
    </>
  );
}
