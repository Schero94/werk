import {existsSync, mkdirSync, writeFileSync} from 'node:fs';
import {homedir} from 'node:os';
import {join} from 'node:path';

import {type CliOptions, HELP_TEXT, parseCliArgs} from './args.ts';
import {chat} from './commands/chat.ts';
import {bots, mcp, settings, threads} from './commands/info.ts';
import {login, logout} from './commands/login.ts';
import {runPrint} from './commands/print.ts';
import type {ConnectOptions, HostConnection} from './host/connect.ts';
import {resolveDataDir} from './host/data-dir.ts';
import {terminalNotifier} from './host/notify.ts';

export interface MainIo {
  stdin: NodeJS.ReadableStream & {isTTY?: boolean};
  stdout: NodeJS.WritableStream;
  stderr: NodeJS.WritableStream;
  env: NodeJS.ProcessEnv;
  cwd: string;
  /** Aborts a `-p` run (Ctrl-C). */
  signal?: AbortSignal;
  /** Test hook: how to reach the host. */
  connect?: (options: ConnectOptions) => Promise<HostConnection>;
}

async function readAll(stream: NodeJS.ReadableStream): Promise<string> {
  const chunks: Buffer[] = [];

  for await (const chunk of stream)
    chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : chunk);

  return Buffer.concat(chunks).toString('utf8').trim();
}

/** Someone at the prompt hears what needs them; a `-p` run or a listing tells nobody. */
const notifierFor = (options: CliOptions, io: MainIo) =>
  (options.command === 'chat' || options.command === 'resume') && io.stdin.isTTY
    ? terminalNotifier(io.stdout, io.env)
    : undefined;

/** Boots or attaches to the host; loaded only when needed, so `--help` and `login` don't load the host. */
const connectHost = async (options: ConnectOptions) =>
  (await import('./host/connect.ts')).connectHost(options);

/**
 * Points once per data folder to the JSONL sessions `loop` kept before it ran on the host
 * (`~/.n8n-loop/cli/sessions`): they aren't threads, so `loop threads` and the app don't list them.
 */
function noticeOldSessions(dataDir: string, err: (text: string) => void): void {
  const old = join(homedir(), '.n8n-loop', 'cli', 'sessions');
  const told = join(dataDir, 'cli-old-sessions-noticed');
  if (!existsSync(old) || existsSync(told)) return;

  err(
    `loop: sessions from before loop used the app's threads are in ${old}; they weren't imported.\n`,
  );

  try {
    mkdirSync(dataDir, {recursive: true});
    writeFileSync(told, '');
  } catch {
    // Told again next time.
  }
}

/** Runs `loop` with `argv` (without node and the script); resolves to the exit code. */
export async function main(
  argv: readonly string[],
  io: MainIo,
): Promise<number> {
  const options = parseCliArgs(argv, io.env, io.cwd);
  const out = (text: string) => void io.stdout.write(text);
  const err = (text: string) => void io.stderr.write(text);

  if (options.help) {
    out(HELP_TEXT);

    return 0;
  }

  const dataDir = () =>
    resolveDataDir({flag: options.dataDir, env: io.env, cwd: io.cwd});

  if (options.command === 'login')
    return login(dataDir(), options.server, {write: out, env: io.env});
  if (options.command === 'logout') return logout(dataDir(), {write: out});

  // Piped in with no prompt: the prompt is what was piped, as `-p` reads it.
  if (options.command === 'chat' && !io.stdin.isTTY) {
    options.command = 'run';
    options.prompt = await readAll(io.stdin);
  }

  if (options.command === 'run') {
    if (!options.prompt?.trim()) {
      err(
        'Error: no prompt provided. Pass -p "<prompt>" or pipe a prompt on stdin.\n\n',
      );

      err(HELP_TEXT);

      return 1;
    }
  }

  noticeOldSessions(dataDir(), err);
  const notify = notifierFor(options, io);
  const connection = await (io.connect ?? connectHost)({
    ...(options.dataDir && {dataDir: options.dataDir}),
    local: options.local,
    cwd: io.cwd,
    env: io.env,
    ...(notify && {notify}),
  });

  try {
    const {client} = connection;
    const chatIo = {
      input: io.stdin,
      output: io.stdout,
      dataDir: dataDir(),
      env: io.env,
      ...(notify && {notify}),
    };

    switch (options.command) {
      case 'run': {
        const result = await runPrint(client, options, options.prompt ?? '', {
          env: io.env,
          stdout: out,
          stderr: err,
          ...(io.signal && {signal: io.signal}),
        });

        return result.status === 'completed' ? 0 : 1;
      }

      case 'chat':
        return await chat(client, options, chatIo);

      case 'resume': {
        const threadId = options.args[0];
        if (!threadId) throw new Error('Usage: loop resume <thread id>');

        return await chat(client, options, {...chatIo, threadId});
      }

      case 'threads':
        return await threads(client, options, out);
      case 'bots':
        return await bots(client, options, out);
      case 'mcp':
        return await mcp(client, options, out, io.env);
      case 'settings':
        return await settings(client, options, out);
    }
  } finally {
    await connection.close();
  }
}
