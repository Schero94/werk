import {HELP_TEXT, parseCliArgs} from './args.ts';
import {runCli} from './run.ts';

async function readStdin(): Promise<string> {
  if (process.stdin.isTTY) return '';

  const chunks: Buffer[] = [];

  for await (const chunk of process.stdin) {
    chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : chunk);
  }

  return Buffer.concat(chunks).toString('utf8').trim();
}

async function main(): Promise<void> {
  const options = parseCliArgs(process.argv.slice(2));

  if (options.help) {
    process.stdout.write(HELP_TEXT);

    return;
  }

  const prompt = options.prompt ?? (await readStdin());

  if (!prompt.trim()) {
    process.stderr.write(
      'Error: no prompt provided. Pass -p "<prompt>" or pipe a prompt on stdin.\n\n',
    );

    process.stderr.write(HELP_TEXT);
    process.exitCode = 1;

    return;
  }

  const controller = new AbortController();

  const onSignal = (): void => {
    controller.abort(new Error('Interrupted'));
  };

  process.once('SIGINT', onSignal);
  process.once('SIGTERM', onSignal);

  try {
    const result = await runCli(options, prompt, {signal: controller.signal});

    if (result.status !== 'completed') {
      process.exitCode = 1;
    }
  } finally {
    process.off('SIGINT', onSignal);
    process.off('SIGTERM', onSignal);
  }
}

try {
  await main();
} catch (error) {
  const message = error instanceof Error ? error.message : String(error);
  process.stderr.write(`Error: ${message}\n`);
  process.exitCode = 1;
}
