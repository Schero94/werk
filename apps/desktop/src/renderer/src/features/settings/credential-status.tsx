import type {CredentialSummary} from '@rokura/protocol/host-api/types';

import {Tooltip, TooltipContent, TooltipTrigger} from '@/components/ui/tooltip';

type Tone = 'good' | 'bad' | 'warn' | 'idle';

const RING: Record<Tone, string> = {
  good: 'bg-emerald-500/20',
  bad: 'bg-red-500/20',
  warn: 'bg-amber-500/20',
  idle: 'bg-ink/10',
};

const DOT: Record<Tone, string> = {
  good: 'bg-emerald-500/70',
  bad: 'bg-red-500/70',
  warn: 'bg-amber-500/70',
  idle: 'bg-ink/30',
};

/** What a credential's connection check says, in words and as a tone. */
export function credentialStatus(c: CredentialSummary): {
  tone: Tone;
  label: string;
  pulse?: boolean;
} {
  if (!c.hasKey) return {tone: 'warn', label: 'No key'};

  switch (c.status) {
    case 'checking':
      return {tone: 'idle', label: 'Checking connection…', pulse: true};
    case 'connected':
      return {tone: 'good', label: 'Connected'};
    case 'error':
      return {tone: 'bad', label: c.statusMessage ?? 'Connection failed'};
    default:
      return {tone: 'idle', label: 'Not checked yet'};
  }
}

/** A ringed dot for a credential's state, with the details on hover. */
export function CredentialStatusDot({
  credential,
}: {
  credential: CredentialSummary;
}) {
  const {tone, label, pulse} = credentialStatus(credential);

  return (
    <Tooltip>
      <TooltipTrigger
        render={<span role="img" aria-label={label} />}
        className={`flex size-3 items-center justify-center rounded-full ${RING[tone]} ${
          pulse ? 'animate-pulse' : ''
        }`}
      >
        <span className={`size-1.5 rounded-full ${DOT[tone]}`} />
      </TooltipTrigger>
      <TooltipContent className="max-w-64">{label}</TooltipContent>
    </Tooltip>
  );
}
