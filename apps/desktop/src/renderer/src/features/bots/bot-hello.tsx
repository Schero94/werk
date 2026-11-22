import {describeSchedule} from '@n8n-loop/protocol/host-api/automations';
import {type Bot, type BotRoutine} from '@n8n-loop/protocol/host-api/bots';
import {CalendarClockIcon, Settings2Icon} from 'lucide-react';
import type {ReactNode} from 'react';

import {Button} from '@/components/ui/button';
import {PixelDither} from '@/features/home/home';
import {McpLogo} from '@/features/mcp/mcp-icons';
import {ProjectGlyph} from '@/features/projects/project-icon';
import {POLICIES} from '@/features/settings';

/** The job's first line, for places with room for one. */
function jobLine(bot: Bot): string {
  return bot.job.trim().split('\n')[0] ?? '';
}

/** A bot's conversation before anything is in it: who it is, what it does on its own, and the box to talk to it. */
export function BotHello({
  bot,
  composer,
  onSettings,
  onRunRoutine,
}: {
  bot: Bot;
  composer: ReactNode;
  onSettings: () => void;
  /** Sends a routine into the conversation now, as a first thing to do. */
  onRunRoutine: (routine: BotRoutine) => void;
}) {
  const routines = bot.routines.filter(r => r.prompt.trim());

  return (
    <div className="relative isolate flex min-h-full w-full animate-[rise-in_300ms_var(--ease-out)] flex-col pt-8">
      <PixelDither />
      <div className="flex flex-1 flex-col items-center justify-center gap-5 px-8 py-10 text-center">
        <ProjectGlyph
          icon={bot.icon && {...bot.icon, background: true}}
          size={64}
        />
        <div className="flex max-w-[480px] flex-col items-center gap-1.5">
          <h1 className="text-[20px] leading-tight font-normal text-ink">
            Say hi to {bot.name}
          </h1>
          {jobLine(bot) && (
            <p className="line-clamp-3 type-body text-muted-ink">
              {jobLine(bot)}
            </p>
          )}
          <Button
            variant="ghost"
            size="xs"
            className="mt-1 text-muted-ink"
            onClick={onSettings}
          >
            <Settings2Icon size={12} />
            Settings
          </Button>
        </div>
      </div>

      <div className="w-full overflow-hidden [scrollbar-gutter:stable_both-edges]">
        <div className="mx-auto w-full max-w-(--content-width) px-8 pb-4">
          {routines.length > 0 && (
            <section className="flex flex-col">
              <h2 className="px-1 pb-1 type-caption text-muted-soft">
                On its own
              </h2>
              <ul className="flex flex-col divide-y divide-hairline-soft">
                {routines.map(r => (
                  <li key={r.id}>
                    <button
                      type="button"
                      className="flex w-full items-center gap-2.5 px-1 py-2 text-left text-[13px] text-muted-ink transition-colors hover:text-ink"
                      title="Run it now"
                      onClick={() => onRunRoutine(r)}
                    >
                      <CalendarClockIcon size={14} className="shrink-0" />
                      <span className="min-w-0 flex-1 truncate">
                        {r.prompt.split('\n')[0]}
                      </span>
                      <span className="shrink-0 type-small text-muted-soft">
                        {r.enabled ? describeSchedule(r.schedule) : 'Paused'}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </div>
      </div>
      {composer}
    </div>
  );
}

/** Under the box in a bot's conversation: who the message goes to and what it works with, in place of folders and branches. */
export function BotLine({bot}: {bot: Bot}) {
  const policy = POLICIES.find(p => p.value === bot.policy);

  return (
    <span className="inline-flex min-w-0 items-center gap-[5px]">
      <ProjectGlyph icon={bot.icon} size={11} />
      <span className="truncate">{bot.name}</span>
      {bot.mcpServers.length > 0 && (
        <span
          className="inline-flex items-center gap-1 pl-2"
          title={`Uses ${bot.mcpServers.join(', ')}`}
        >
          {bot.mcpServers.slice(0, 5).map(s => (
            <McpLogo key={s} server={s} size={11} />
          ))}
        </span>
      )}
      {policy && <span className="pl-2 dark:opacity-70">{policy.label}</span>}
    </span>
  );
}

/** Over a bot's conversation: who it is, with its settings a click away. */
export function BotHeader({
  bot,
  onSettings,
}: {
  bot: Bot;
  onSettings: () => void;
}) {
  return (
    <div className="flex flex-col">
      <Button
        variant="outline"
        size="xs"
        className="max-w-full self-center"
        onClick={onSettings}
        title="Bot settings"
      >
        <ProjectGlyph icon={bot.icon} size={12} />
        <span className="truncate">
          {bot.name}
          {jobLine(bot) ? ` · ${jobLine(bot)}` : ''}
        </span>
        <Settings2Icon size={11} />
      </Button>
    </div>
  );
}
