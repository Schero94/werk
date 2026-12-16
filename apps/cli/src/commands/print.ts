import {randomUUID} from 'node:crypto';

import type {HostClient} from '@n8n-loop/host';

import type {CliOptions} from '../args.ts';
import {unattendedAnswer} from '../host/cards.ts';
import {ensureProject} from '../host/project.ts';
import {modelForRun} from '../host/run-model.ts';
import {cancelTurn, followTurn} from '../host/turn.ts';
import {type CliResult, createOutputWriter} from '../output.ts';

export interface PrintIo {
  env: NodeJS.ProcessEnv;
  stdout: (chunk: string) => void;
  stderr: (chunk: string) => void;
  signal?: AbortSignal;
}

/**
 * `loop -p`: one unattended turn in a new thread of the folder's project, through the host. Cards are answered by the
 * run's policy (`--policy`, else the app's), and the thread is told nobody is there to ask.
 */
export async function runPrint(
  client: HostClient,
  options: CliOptions,
  prompt: string,
  io: PrintIo,
): Promise<CliResult> {
  const project = await ensureProject(client, options.cwd);
  const model = await modelForRun(client, {...options, env: io.env});
  const policy = options.policy ?? (await client.invoke('getSettings')).policy;
  const writer = createOutputWriter(options.output, io.stdout, io.stderr);
  const threadId = randomUUID();
  const startedAt = Date.now();
  let text = '';

  const turn = followTurn(client, threadId, {
    onEvent(event) {
      if (event.type === 'assistant.delta') text += event.text;
      writer.onEvent(event);
    },
    answer: card => unattendedAnswer(policy, card.action),
  });

  const stop = () => cancelTurn(client, threadId);

  try {
    await client.invoke('startThread', {
      projectId: project.id,
      id: threadId,
      text: prompt,
      attachments: [],
      ...(model && {model}),
      ...(options.effort && {effort: options.effort}),
      ...(options.policy && {policy: options.policy}),
      ...(options.contextLimit && {contextLimit: options.contextLimit}),
      unattended: true,
    });
  } catch (err) {
    turn.stop();
    throw err;
  }

  if (io.signal?.aborted) stop();
  else io.signal?.addEventListener('abort', stop, {once: true});

  try {
    const finished = await turn.done;
    const result: CliResult = {
      sessionId: threadId,
      status: finished.status,
      text,
      usage: finished.usage,
      durationMs: finished.durationMs ?? Date.now() - startedAt,
      ...(finished.error && {error: finished.error}),
    };

    writer.finish(result);

    return result;
  } finally {
    io.signal?.removeEventListener('abort', stop);
  }
}
