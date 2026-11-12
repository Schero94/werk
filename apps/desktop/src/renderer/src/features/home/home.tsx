import type {Project} from '@rokura/protocol/host-api/types';
import {CircleAlertIcon} from 'lucide-react';
import type {ReactNode} from 'react';

import {
  BranchIcon,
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
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import {ProjectGlyph} from '@/features/projects';
import {local} from '@/lib/host';

interface Step {
  title: string;
  detail: string;
  icon: typeof FolderIcon;
}

const DESCRIBE: Step = {
  title: 'Describe a task',
  detail: 'Say what you want done, in plain language.',
  icon: ComposeIcon,
};

/** On this computer: n8n Loop works in folders you pick. */
const LOCAL_INTRO = {
  title: 'Start with a folder.',
  description:
    'n8n Loop reads and edits code only inside the folders you give it.',
  steps: [
    {
      title: 'Add folders',
      detail: 'Choose the folders n8n Loop can read and edit.',
      icon: FolderIcon,
    },
    DESCRIBE,
    {
      title: 'Review the changes',
      detail: 'Look over what n8n Loop changed before you keep it.',
      icon: CheckIcon,
    },
  ] satisfies Step[],
};

/** On a cloud host: each thread clones a repository into its own sandbox, and nothing runs on this device. */
const CLOUD_INTRO = {
  title: 'Start with a repository.',
  description:
    'Each thread works on its own copy of your repository in a cloud sandbox, so nothing runs on this device.',
  steps: [
    {
      title: 'Add a repository',
      detail: 'Paste its git URL. Private ones need a git token in settings.',
      icon: BranchIcon,
    },
    DESCRIBE,
    {
      title: 'Review, then push',
      detail:
        'n8n Loop commits on a branch of its own. Look it over before you push it.',
      icon: CheckIcon,
    },
  ] satisfies Step[],
};

export function Welcome({onCreateProject}: {onCreateProject: () => void}) {
  const intro = local() ? LOCAL_INTRO : CLOUD_INTRO;

  return (
    <Page>
      <PageBody>
        <PageHeader>
          <Logo size={80} animated className="mb-2" />
          <PageTitle>{intro.title}</PageTitle>
          <PageDescription>{intro.description}</PageDescription>
        </PageHeader>

        <SettingsGroup>
          <SettingsGroupHead>
            <SettingsGroupTitle>How it works</SettingsGroupTitle>
          </SettingsGroupHead>
          <SettingsCard>
            {intro.steps.map(({title, detail, icon: Icon}) => (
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
  card,
  onOpenSettings,
  onEditProject,
}: {
  error: string;
  /** Replaces the plain alert, e.g. the API key card that fixes the error in place. */
  card?: ReactNode;
  source: 'project' | 'settings' | 'cloud' | null;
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
          n8n Loop can't start yet.
        </h1>
        {card ?? (
          <Alert variant="destructive" className="max-w-[560px]">
            <CircleAlertIcon />
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        )}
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
  projects,
  onProject,
  onNewProject,
  composer,
}: {
  project: Project;
  /** Projects the thread could start in instead; picking one starts it there. */
  projects: Project[];
  onProject: (projectId: string) => void;
  /** Opens the form for a new project. */
  onNewProject: () => void;
  /** The composer, with the line saying where the thread works under it. */
  composer: ReactNode;
}) {
  return (
    // The greeting fills the page and the composer sits at the bottom, where the docked one will be once it starts.
    <div className="flex min-h-full w-full animate-[rise-in_300ms_var(--ease-out)] flex-col pt-8">
      <div className="flex flex-1 flex-col items-center justify-center gap-5 py-10 text-center">
        <Mascot size={88} />
        <h1 className="text-[20px] leading-tight font-normal text-ink">
          What should we build in{' '}
          <DropdownMenu>
            <DropdownMenuTrigger
              className="cursor-pointer underline decoration-muted-soft decoration-dotted underline-offset-4 outline-none hover:decoration-ink"
              title="Choose a project"
            >
              {project.name}
            </DropdownMenuTrigger>
            <DropdownMenuContent
              align="center"
              sideOffset={6}
              className="min-w-48"
            >
              {projects.map(p => (
                <DropdownMenuItem key={p.id} onClick={() => onProject(p.id)}>
                  <ProjectGlyph icon={p.icon} size={13} />
                  <span className="flex-1 truncate">{p.name}</span>
                  {p.id === project.id && <CheckIcon size={13} />}
                </DropdownMenuItem>
              ))}
              <DropdownMenuSeparator />
              <DropdownMenuItem onClick={onNewProject}>
                <PlusIcon size={13} />
                <span className="flex-1">New project</span>
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
          ?
        </h1>
      </div>

      {composer}
    </div>
  );
}
