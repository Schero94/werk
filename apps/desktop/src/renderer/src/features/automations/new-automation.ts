import type {ApprovalPolicy, Attachment} from '@n8n-loop/protocol';
import type {AutomationInput} from '@n8n-loop/protocol/host-api/automations';

import {IDEAS} from './run-format';

/** What the edit page starts from: a saved automation, or a new one. */
export type Initial = Omit<AutomationInput, 'attachments'> & {
  attachments?: Attachment[];
};

/** A new automation: blank, or filled from an idea, in the project the user is in, starting from the app's approval policy like a new thread does. */
export function newAutomation(
  projectId: string,
  idea: number | undefined,
  policy: ApprovalPolicy,
): Initial {
  const from = idea === undefined ? undefined : IDEAS[idea];

  return {
    name: from?.name ?? '',
    prompt: from?.prompt ?? '',
    projectId,
    modelId: null,
    effort: null,
    policy,
    network: null,
    mcpServers: from ? from.mcpServers : null,
    schedule: from?.schedule ?? {kind: 'weekdays', time: '08:00'},
    enabled: true,
    notify: true,
  };
}
