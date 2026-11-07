import {
  ChevronRightIcon,
  FolderIcon,
  GitCommitHorizontalIcon,
} from 'lucide-react';
import {useId, useState} from 'react';

import {SpinnerIcon} from '@/components/icons';
import {useArtifacts} from '@/features/artifacts/context';
import {cn} from '@/lib/utils';

import type {Item} from './transcript-reducer';

const linkClass =
  'cursor-pointer rounded-sm type-caption text-muted-ink underline-offset-4 hover:text-ink hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring';

/** Lines of the message body shown before "Show more". */
const BODY_LINES = 3;

/** What became of a commit request, read from the agent's `git commit` and `git push` calls after it. */
export interface CommitOutcome {
  status: 'pending' | 'committed' | 'failed';
  message?: string;
  /** The short hash git printed, e.g. "a3f9c1e". */
  hash?: string;
  pushed?: boolean;
}

/**
 * A commit request in the frame the subagent and error cards use: a header saying where it stands, and an inset panel
 * led by the commit message the agent wrote, with the staged files behind "Show files". A large commit stays readable: the
 * body shows three lines until asked for more, and the files are grouped by folder in a list that scrolls in the card.
 */
export function CommitRequestCard({
  paths,
  push,
  outcome,
  running,
}: {
  paths: string[];
  push?: boolean;
  outcome?: CommitOutcome;
  /** Whether the thread is still working, so a request without a commit yet is in progress rather than abandoned. */
  running: boolean;
}) {
  const id = useId();
  const [files, setFiles] = useState(false);
  const [more, setMore] = useState(false);
  const status = outcome?.status ?? 'pending';
  const waiting = status === 'pending' && running;
  const [subject, ...rest] = (outcome?.message ?? '').split('\n');
  const body = unwrap(rest.join('\n').trim());
  const long = body.split('\n').length > BODY_LINES || body.length > 240;
  const groups = byFolder(paths);
  const fileCount = `${paths.length} ${paths.length === 1 ? 'file' : 'files'}`;
  const count =
    groups.length > 1 ? `${fileCount} in ${groups.length} folders` : fileCount;

  const title =
    status === 'committed'
      ? outcome?.pushed
        ? 'Committed and pushed'
        : 'Committed'
      : status === 'failed'
        ? 'Commit failed'
        : push
          ? 'Commit and push'
          : 'Commit changes';

  return (
    <div className="w-[480px] max-w-full overflow-hidden rounded-[16px] rounded-br-[6px] border border-hairline bg-surface-card">
      <div className="flex items-center gap-2 px-4 pt-2.5 pb-2">
        <GitCommitHorizontalIcon
          size={14}
          className="shrink-0 text-muted-ink"
        />
        <span className="min-w-0 type-small font-medium text-ink">{title}</span>
        <span className="type-caption text-muted-ink">· {count}</span>
        <span className="ml-auto flex shrink-0 items-center gap-2 type-caption text-muted-soft">
          {outcome?.hash ? (
            <span className="inline-flex h-5 items-center rounded-full border border-hairline-soft bg-surface px-2 font-mono text-[11.5px] text-muted-ink">
              {outcome.hash}
            </span>
          ) : (
            waiting && <SpinnerIcon size={12} />
          )}
        </span>
      </div>

      <div className="mx-2 mb-2 flex flex-col gap-2.5 rounded-[12px] border border-hairline-soft bg-surface px-3 py-2.5">
        {subject ? (
          <div className="flex flex-col gap-1">
            <p className="type-small font-medium wrap-break-word text-pretty text-ink">
              {subject}
            </p>
            {body && (
              <p
                className={cn(
                  'type-small whitespace-pre-wrap text-pretty text-muted-ink',
                  more ? 'max-h-[240px] overflow-y-auto pr-1' : 'line-clamp-3',
                )}
              >
                {body}
              </p>
            )}
          </div>
        ) : waiting ? (
          <p className="type-small text-muted-ink">
            <span className="animate-thinking">
              Writing the commit message…
            </span>
          </p>
        ) : (
          <p className="type-small text-muted-ink">
            {status === 'failed'
              ? "The commit didn't go through."
              : 'No commit was made.'}
          </p>
        )}

        {files && (
          <div
            id={`${id}-files`}
            className="-mx-1 max-h-[280px] overflow-y-auto rounded-[8px] border border-hairline-soft bg-surface-card/60 py-1"
          >
            {groups.map(([dir, names]) => (
              <Folder key={dir} dir={dir} names={names} />
            ))}
          </div>
        )}

        <div className="flex items-center gap-3">
          {long && (
            <button
              type="button"
              aria-expanded={more}
              onClick={() => setMore(m => !m)}
              className={linkClass}
            >
              {more ? 'Show less' : 'Show more'}
            </button>
          )}
          <button
            type="button"
            aria-expanded={files}
            aria-controls={`${id}-files`}
            onClick={() => setFiles(f => !f)}
            className={linkClass}
          >
            {files ? 'Hide files' : `Show ${fileCount}`}
          </button>
        </div>
      </div>
    </div>
  );
}

/**
 * Joins the lines git messages are hard-wrapped at (~72 columns) so the text reflows to the card's width instead of
 * breaking mid-sentence. Blank lines (paragraphs) and list items keep their breaks.
 */
function unwrap(text: string): string {
  return text
    .split(/\n\s*\n/)
    .map(para => para.replace(/\n(?!\s*(?:[-*+•]|\d+[.)])\s)\s*/g, ' '))
    .join('\n\n');
}

/** Files grouped by folder, folders in the order they first appear. */
function byFolder(paths: string[]): [string, string[]][] {
  const groups = new Map<string, string[]>();

  for (const path of paths) {
    const slash = path.lastIndexOf('/');
    const dir = path.slice(0, slash + 1) || './';
    const names = groups.get(dir) ?? [];
    names.push(path.slice(slash + 1));
    groups.set(dir, names);
  }

  return [...groups];
}

/**
 * A folder and its file count, opening to the file names alone since the folder is said once above them. A long folder
 * is cut from the left, so its last, most telling part stays visible.
 */
function Folder({dir, names}: {dir: string; names: string[]}) {
  const [open, setOpen] = useState(false);
  const {openFile} = useArtifacts();

  return (
    <div>
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen(o => !o)}
        className="sticky top-0 flex w-full cursor-pointer items-center gap-1.5 bg-surface-card px-2.5 py-1 text-left"
      >
        <ChevronRightIcon
          size={12}
          className={cn(
            'shrink-0 text-muted-soft transition-transform duration-(--duration-fast)',
            open && 'rotate-90',
          )}
        />
        <FolderIcon size={12} className="shrink-0 text-muted-soft" />
        <span
          className="min-w-0 truncate text-left font-mono text-[11.5px] text-muted-ink [direction:rtl]"
          title={dir}
        >
          <bdi>{dir}</bdi>
        </span>
        <span className="ml-auto shrink-0 type-caption tabular-nums text-muted-soft">
          {names.length}
        </span>
      </button>
      {open && (
        <ul className="flex flex-col pb-1">
          {names.map(name => (
            <li key={name} className="flex min-w-0 pr-2.5 pl-[42px]">
              {openFile ? (
                <button
                  type="button"
                  onClick={() => openFile(dir === './' ? name : dir + name)}
                  className="min-w-0 cursor-pointer truncate rounded-sm py-px text-left font-mono text-[11.5px] text-ink underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-focus-ring"
                  title={`Open ${dir + name}`}
                >
                  {name}
                </button>
              ) : (
                <span
                  className="truncate py-px font-mono text-[11.5px] text-ink"
                  title={dir + name}
                >
                  {name}
                </span>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** For each commit request in `items`, by its id, what the agent's calls up to the next user message did with it. */
export function commitOutcomes(items: Item[]): Map<string, CommitOutcome> {
  const outcomes = new Map<string, CommitOutcome>();
  let current: CommitOutcome | null = null;

  for (const item of items) {
    if (item.kind === 'user') {
      // A message steered into the turn doesn't end the request it's working on.
      if (item.steered) continue;
      current = item.intent?.kind === 'commit' ? {status: 'pending'} : null;
      if (current) outcomes.set(item.id, current);
      continue;
    }

    if (!current || item.kind !== 'tool' || item.tool !== 'run_command')
      continue;
    const command = commandOf(item.input);

    if (/\bgit\s+commit\b/.test(command)) {
      const message = commitMessage(command);
      if (message) current.message = message;

      if (item.status === 'ok') {
        current.status = 'committed';
        current.hash =
          item.output.match(
            /^\[[^\]\s]+(?: \([^)]*\))? ([0-9a-f]{7,})\]/m,
          )?.[1] ?? current.hash;
      } else if (item.status === 'error' && current.status !== 'committed') {
        current.status = 'failed';
      }
    }

    if (/\bgit\s+push\b/.test(command) && item.status === 'ok')
      current.pushed = true;
  }

  return outcomes;
}

function commandOf(input: unknown): string {
  const c =
    input && typeof input === 'object'
      ? (input as {command?: unknown}).command
      : undefined;

  return typeof c === 'string' ? c : '';
}

/** The message a `git commit` command sets: its `-m` parts joined as git joins them, or a heredoc's text. */
function commitMessage(command: string): string | undefined {
  const heredoc = command.match(/<<-?\s*['"]?(\w+)['"]?\n([\s\S]*?)\n\s*\1\b/);
  if (heredoc) return heredoc[2]!.trim();
  const parts: string[] = [];
  const re =
    /(?:^|\s)(?:-m|--message)(?:\s+|=)("((?:[^"\\]|\\.)*)"|'([^']*)'|(\S+))/g;

  for (const m of command.matchAll(re)) {
    const text =
      m[2] !== undefined
        ? m[2].replace(/\\(["\\$`])/g, '$1')
        : (m[3] ?? m[4] ?? '');

    parts.push(text.trim());
  }

  return parts.length ? parts.join('\n\n') : undefined;
}
