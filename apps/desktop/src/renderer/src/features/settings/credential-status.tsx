import type {CredentialSummary} from '@n8n-loop/protocol/host-api/types';

import {StatusDot, type StatusTone as Tone} from '@/components/status-dot';
import {Tooltip, TooltipContent, TooltipTrigger} from '@/components/ui/tooltip';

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
        className="flex"
      >
        <StatusDot tone={tone} pulse={pulse} />
      </TooltipTrigger>
      <TooltipContent className="max-w-64">{label}</TooltipContent>
    </Tooltip>
  );
}
