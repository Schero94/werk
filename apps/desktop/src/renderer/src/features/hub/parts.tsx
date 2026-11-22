import type {Project} from '@n8n-loop/protocol/host-api/types';
import {FolderIcon} from 'lucide-react';
import type {ReactNode} from 'react';

import {Badge} from '@/components/ui/badge';
import {McpLogo} from '@/features/mcp';
import {ProjectGlyph} from '@/features/projects';

import type {RunState} from './run-format';

/** "Needs you" and "Failed" as the app's badges; other states need no tag. */
export function RunBadge({state}: {state: RunState}) {
  if (state === 'waiting') return <Badge variant="warning">Needs you</Badge>;
  if (state === 'failed') return <Badge variant="destructive">Failed</Badge>;

  return null;
}

export function ServerStack({names}: {names: readonly string[] | null}) {
  if (names === null)
    return <span className="type-caption text-muted-ink">All MCP servers</span>;
  if (names.length === 0)
    return <span className="type-caption text-muted-soft">No MCP servers</span>;

  return (
    <span className="flex items-center -space-x-1">
      {names.map(n => (
        <span
          key={n}
          className="flex rounded-[5px] ring-2 ring-surface"
          title={n}
        >
          <McpLogo server={n} size={16} />
        </span>
      ))}
    </span>
  );
}

export function Meta({icon, children}: {icon: ReactNode; children: ReactNode}) {
  return (
    <span className="inline-flex items-center gap-1.5 type-caption text-muted-ink [&_svg]:text-muted-soft">
      {icon}
      {children}
    </span>
  );
}

export function ProjectMeta({project}: {project: Project | undefined}) {
  if (!project)
    return (
      <Meta icon={<FolderIcon size={12} />}>
        <span>A removed project</span>
      </Meta>
    );

  return (
    <Meta icon={<ProjectGlyph icon={project.icon} size={12} />}>
      {project.name}
    </Meta>
  );
}
