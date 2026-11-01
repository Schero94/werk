import type {Project} from '@shared/types';
import {CircleAlertIcon, GitBranchIcon} from 'lucide-react';
import {type ReactNode, useEffect, useState} from 'react';

import {
  CheckIcon,
  ComposeIcon,
  FolderIcon,
  PlusIcon,
  SettingsIcon,
} from '@/components/icons';
import {
  ItemDetail,
  ItemIcon,
  ItemMain,
  ItemName,
  ItemRow,
  ItemText,
} from '@/components/item-row';
import {Logo} from '@/components/logo';
import {Mascot} from '@/components/mascot';
import {
  Page,
  PageActions,
  PageBody,
  PageDescription,
  PageHeader,
  PageTitle,
} from '@/components/page';
import {
  SettingsCard,
  SettingsGroup,
  SettingsGroupHead,
  SettingsGroupTitle,
} from '@/components/settings-group';
import {Alert, AlertDescription} from '@/components/ui/alert';
import {Button} from '@/components/ui/button';
import {SourceIcon, sourceDetail} from '@/features/projects';

const STEPS: {title: string; detail: string; icon: typeof FolderIcon}[] = [
  {
    title: 'Add folders',
    detail: 'Choose the folders Roku can read and edit.',
    icon: FolderIcon,
  },
  {
    title: 'Describe a task',
    detail: 'Say what you want done, in plain language.',
    icon: ComposeIcon,
  },
  {
    title: 'Review the changes',
    detail: 'Look over what Roku changed before you keep it.',
    icon: CheckIcon,
  },
];

export function Welcome({onCreateProject}: {onCreateProject: () => void}) {
  return (
    <Page>
      <PageBody>
        <PageHeader>
          <Logo size={80} animated className="mb-2" />
          <PageTitle>Start with a folder.</PageTitle>
          <PageDescription>
            Roku reads and edits code only inside the folders you give it.
          </PageDescription>
        </PageHeader>

        <SettingsGroup>
          <SettingsGroupHead>
            <SettingsGroupTitle>How it works</SettingsGroupTitle>
          </SettingsGroupHead>
          <SettingsCard>
            {STEPS.map(({title, detail, icon: Icon}) => (
              <ItemRow key={title}>
                <ItemMain>
                  <ItemIcon>
                    <Icon size={16} />
                  </ItemIcon>
                  <ItemText>
                    <ItemName>{title}</ItemName>
                    <ItemDetail>{detail}</ItemDetail>
                  </ItemText>
                </ItemMain>
              </ItemRow>
            ))}
          </SettingsCard>
        </SettingsGroup>

        <PageActions>
          <Button onClick={onCreateProject}>
            <PlusIcon size={13} />
            New project
          </Button>
        </PageActions>
      </PageBody>
    </Page>
  );
}

export function StartError({
  error,
  source,
  onOpenSettings,
  onEditProject,
}: {
  error: string;
  source: 'project' | 'settings' | null;
  onOpenSettings: () => void;
  onEditProject: () => void;
}) {
  return (
    <div className="mx-auto flex min-h-full max-w-(--content-width) animate-[rise-in_400ms_var(--ease-out)] flex-col justify-center gap-12 px-6 pt-16 pb-8">
      <div className="flex flex-col items-start gap-4">
        <Mascot size={72} expression="worried" />
        <span className="type-eyebrow uppercase text-muted-ink">
          Almost there
        </span>
        <h1 className="max-w-[620px] type-display text-ink">
          Roku can't start yet.
        </h1>
        <Alert variant="destructive" className="max-w-[560px]">
          <CircleAlertIcon />
          <AlertDescription>{error}</AlertDescription>
        </Alert>
        {source === 'project' ? (
          <Button size="lg" onClick={onEditProject}>
            <FolderIcon />
            Edit project
          </Button>
        ) : (
          <Button size="lg" onClick={onOpenSettings}>
            <SettingsIcon />
            Open settings
          </Button>
        )}
      </div>
    </div>
  );
}

/** An empty thread: the project it works in, the composer front and centre, and a way back to recent work. */
export function NewThread({
  project,
  worktreeId,
  composer,
}: {
  project: Project;
  /** The worktree the thread will work in, or null for Local. */
  worktreeId: string | null;
  composer: ReactNode;
}) {
  const [currentBranch, setCurrentBranch] = useState<string | null>(null);
  useEffect(() => {
    if (worktreeId) return;
    let stale = false;
    window.rokura
      .getWorktreeStatus(project.id)
      .then(s => !stale && setCurrentBranch(s.git ? s.branch : null))
      .catch(() => !stale && setCurrentBranch(null));

    return () => {
      stale = true;
    };
  }, [project.id, worktreeId]);

  const worktree = worktreeId
    ? project.worktrees.find(w => w.id === worktreeId)
    : undefined;

  const branch = worktree
    ? [...new Set(worktree.repos.map(r => r.branch))].join(', ')
    : worktreeId
      ? null
      : currentBranch;

  return (
    // The empty ::after sits the content a little above centre, where the eye rests.
    <div className="mx-auto flex min-h-full w-full max-w-[720px] animate-[rise-in_300ms_var(--ease-out)] flex-col justify-center px-6 pt-8 pb-6 after:flex-[0_0_12vh]">
      {/* Tucked behind the composer's top edge so it peeks over the box. */}
      <div className="-mb-[18px] flex justify-center" title={project.name}>
        <Mascot size={64} />
      </div>

      <div className="flex flex-col gap-2.5">
        {composer}
        {/* The folders this thread works in, quietly under the composer. */}
        <p className="flex flex-wrap gap-3 px-3 text-[12px] text-muted-soft">
          {project.sources.map(a => (
            <span
              key={a.id}
              className="inline-flex items-center gap-[5px]"
              title={a.problem ?? sourceDetail(a)}
            >
              <SourceIcon kind={a.kind} size={11} />
              {a.name}
            </span>
          ))}
          {branch && (
            <span
              className="inline-flex items-center gap-[5px]"
              title={
                worktree
                  ? `Worktree ${worktree.name}, on ${branch}`
                  : `Local, on ${branch}`
              }
            >
              <GitBranchIcon size={11} />
              {branch}
              <span className="opacity-70">
                ({worktree ? worktree.name : 'Local'})
              </span>
            </span>
          )}
        </p>
      </div>
    </div>
  );
}
