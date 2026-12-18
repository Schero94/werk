import {
  type BotAppEvent,
  type BotTriggerInput,
  type McpTriggerWhen,
  TriggerWhen,
} from '@n8n-loop/protocol/host-api/triggers';

/** Keep the user's JSON (including incomplete edits) until save. Never silently reuse the last valid arguments. */
export type AppEventDraft = Pick<
  McpTriggerWhen,
  'name' | 'account' | 'event' | 'source'
> & {
  argumentsText: string;
  recoveryText: string;
};

export type TriggerDraft = Omit<BotTriggerInput, 'when'> & {
  when: Extract<BotTriggerInput['when'], {source: 'loop'}> | AppEventDraft;
};

export function appEventDraft({
  name,
  account,
  event,
}: BotAppEvent | McpTriggerWhen): AppEventDraft {
  return {
    source: 'mcp',
    name,
    account,
    event,
    argumentsText: '{}',
    recoveryText: '',
  };
}

export function triggerDraft({
  id,
  when,
  prompt,
  gather,
  enabled,
}: BotTriggerInput): TriggerDraft {
  return {
    id,
    prompt,
    enabled,
    ...(gather && {gather}),
    when:
      when.source === 'loop'
        ? when
        : {
            ...appEventDraft(when),
            argumentsText: JSON.stringify(when.arguments, null, 2),
            recoveryText: when.recovery
              ? JSON.stringify(when.recovery, null, 2)
              : '',
          },
  };
}

export function readTrigger({
  when,
  ...rest
}: TriggerDraft): {input: BotTriggerInput} | {error: string} {
  if (when.source === 'loop') return {input: {...rest, when}};

  const {argumentsText, recoveryText, ...event} = when;
  let args: unknown;
  let recovery: unknown;

  try {
    args = JSON.parse(argumentsText);
  } catch {
    return {
      error: 'Enter valid JSON for the event arguments. Use {} for none.',
    };
  }

  try {
    if (recoveryText.trim()) recovery = JSON.parse(recoveryText);
  } catch {
    return {error: 'Enter valid JSON for recovery or leave it blank.'};
  }

  const result = TriggerWhen.safeParse({
    ...event,
    arguments: args,
    ...(recovery !== undefined && {recovery}),
  });

  if (!result.success) {
    const issue = result.error.issues[0];
    if (!issue)
      return {error: 'Check the event arguments and recovery settings.'};

    return {error: `${issue.path.join('.') || 'Event'}: ${issue.message}`};
  }

  return {input: {...rest, when: result.data}};
}
