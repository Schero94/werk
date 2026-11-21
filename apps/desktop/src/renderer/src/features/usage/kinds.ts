import type {UsageSource} from '@n8n-loop/protocol/host-api/types';
import {
  BotIcon,
  EyeIcon,
  GitPullRequestIcon,
  type LucideIcon,
  MoonIcon,
  NetworkIcon,
  SparklesIcon,
  TypeIcon,
} from 'lucide-react';

export interface KindInfo {
  id: UsageSource;
  label: string;
  /** What it is, in a line, for the row's tooltip and the scope's header. */
  about: string;
  icon: LucideIcon;
  /** Doing the work the user asked for, or keeping memory. */
  group: 'work' | 'memory';
  color: string;
}

/** Every kind of model call the usage page tells apart, in the order the page lists them. */
export const KINDS: readonly KindInfo[] = [
  {
    id: 'agent',
    label: 'Agent turns',
    about: "The thread's own model calls",
    icon: BotIcon,
    group: 'work',
    color: 'bg-accent-3',
  },
  {
    id: 'subagent',
    label: 'Subagents',
    about: 'Agents the thread started, on their own model',
    icon: NetworkIcon,
    group: 'work',
    color: 'bg-[#3d86d9]',
  },
  {
    id: 'review',
    label: 'Reviews',
    about: 'Code reviews, review guides and questions about them',
    icon: GitPullRequestIcon,
    group: 'work',
    color: 'bg-[#d98a3d]',
  },
  {
    id: 'title',
    label: 'Thread titles',
    about: 'Naming threads',
    icon: TypeIcon,
    group: 'work',
    color: 'bg-[#a39d93]',
  },
  {
    id: 'observer',
    label: 'Observational memory',
    about: 'The Observer and Reflector condensing long threads',
    icon: EyeIcon,
    group: 'memory',
    color: 'bg-[#8a6fd1]',
  },
  {
    id: 'suggestions',
    label: 'Memory suggestions',
    about: 'Memory watch reading threads for things worth remembering',
    icon: SparklesIcon,
    group: 'memory',
    color: 'bg-[#3c8f55]',
  },
  {
    id: 'dreaming',
    label: 'Memory tidy-up',
    about: 'Dreaming: merging memories and learning skills',
    icon: MoonIcon,
    group: 'memory',
    color: 'bg-[#5aa9a0]',
  },
];

export const kindInfo = (k: UsageSource): KindInfo =>
  KINDS.find(x => x.id === k) ?? KINDS[0]!;
