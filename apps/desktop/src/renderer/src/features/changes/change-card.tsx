import {Fragment} from 'react';

import {useArtifacts} from '@/features/artifacts/context';
import {WithSplitMenu} from '@/features/panes';

import {DiffStat, FilePath} from './diff-stat';
import {CodeViewer, DiffViewer} from './lazy-viewers';

export interface SnippetEdit {
  oldString: string;
  newString: string;
}

/** The header's path; clicking it opens the whole file in its own tab next to the chat, when there's a thread to open it in. */
export function OpenablePath({path}: {path: string}) {
  const {openFile, canSplit} = useArtifacts();
  if (!openFile || !path) return <FilePath path={path} />;

  return (
    <WithSplitMenu
      onOpen={() => openFile(path)}
      onSplit={canSplit ? edge => openFile(path, edge) : undefined}
    >
      <button
        type="button"
        className="flex min-w-0 cursor-pointer rounded text-left hover:underline focus-visible:underline"
        title={`Open ${path}`}
        onClick={() => openFile(path)}
      >
        <FilePath path={path} />
      </button>
    </WithSplitMenu>
  );
}

const lines = (text: string) => (text === '' ? [] : text.split('\n'));

// A Changes page file card's frame and header.
const CARD =
  'overflow-hidden rounded-(--radius-card) border border-hairline bg-code-bg';

const HEADER =
  'flex h-11 items-center gap-2 border-b border-hairline bg-surface px-3';

/** Lines of a file a tool call read, in a Changes page file card with the file's own line numbers. */
export function ExcerptCard({
  path,
  code,
  startLine,
}: {
  path: string;
  code: string;
  startLine: number;
}) {
  const endLine = startLine + lines(code).length - 1;

  return (
    <section className={CARD}>
      <header className={HEADER}>
        <OpenablePath path={path} />
        <span className="ml-auto shrink-0 font-mono text-[12px] whitespace-nowrap text-muted-ink">
          {endLine > startLine
            ? `Lines ${startLine}–${endLine}`
            : `Line ${startLine}`}
        </span>
      </header>
      <CodeViewer path={path} code={code} startLine={startLine} />
    </section>
  );
}

/** Lines an edit adds and removes: what's left once the lines both sides start and end with are set aside. */
function editStats(edits: SnippetEdit[]): {
  additions: number;
  deletions: number;
} {
  let additions = 0;
  let deletions = 0;

  for (const edit of edits) {
    const a = lines(edit.oldString);
    const b = lines(edit.newString);
    let start = 0;
    while (start < a.length && start < b.length && a[start] === b[start])
      start++;
    let end = 0;
    while (
      end < a.length - start &&
      end < b.length - start &&
      a[a.length - 1 - end] === b[b.length - 1 - end]
    )
      end++;
    deletions += a.length - start - end;
    additions += b.length - start - end;
  }

  return {additions, deletions};
}

/**
 * One tool call's change to a file, shown as the Changes page shows a file: the same header and the same Monaco
 * diff, view-only. The call only says what text it replaced, not where, so the diff has no line numbers; a
 * multi_edit's edits follow each other, split by a bar like the diff's hidden-lines bars.
 */
export function ChangeCard({
  path,
  edits,
}: {
  path: string;
  edits: SnippetEdit[];
}) {
  return (
    <section className={CARD}>
      <header className={HEADER}>
        <span className="shrink-0">
          <DiffStat {...editStats(edits)} />
        </span>
        <OpenablePath path={path} />
        {edits.length > 1 && (
          <span className="ml-auto shrink-0 type-caption whitespace-nowrap text-muted-ink">
            {edits.length} edits
          </span>
        )}
      </header>
      {edits.map((edit, i) => (
        // A call's edits are a fixed list
        <Fragment key={i}>
          {i > 0 && (
            <div className="border-y border-hairline bg-code-hunk px-3 py-1 font-mono text-[length:var(--text-caption-size)] text-muted-ink">
              Edit {i + 1} of {edits.length}
            </div>
          )}
          <DiffViewer
            path={path}
            original={edit.oldString}
            modified={edit.newString}
            lineNumbers={false}
          />
        </Fragment>
      ))}
    </section>
  );
}
