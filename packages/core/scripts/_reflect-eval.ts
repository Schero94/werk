// Rewrites the oldest ~10K part of a saved thread's log with one prompt variant on Haiku 5.5, and writes the result
// and its timing. Usage: _reflect-eval.ts <threadId> <variant: ours|mastra> <temperature> <tag>
import {mkdirSync, readFileSync, writeFileSync} from 'node:fs';

import {createAnthropic} from '@ai-sdk/anthropic';
import {streamText, type ModelMessage} from 'ai';

import {unpackHistory} from '../../host/src/stores/thread-packing.ts';
import {
  latestObservation,
  parseOutput,
  REFLECTOR_SYSTEM,
} from '../src/intelligence/memory/index.ts';
import {reflectorPrompt} from '../src/intelligence/memory/prompts.ts';

const [thread, variant, temp, tag] = process.argv.slice(2) as [
  string,
  string,
  string,
  string,
];
const home = `${process.env.HOME}/Library/Application Support/n8n Loop`;
const auth = JSON.parse(readFileSync(`${home}/auth.json`, 'utf8'));
const apiKey = auth.credentials['01afaed2-1bb4-4340-bbe4-00c28e412831'].slice(
  'plain:'.length,
);
const history = unpackHistory<ModelMessage>(
  JSON.parse(readFileSync(`${home}/threads/${thread}.json`, 'utf8')).history,
);
const log = latestObservation(history)!.observation;
const perChar = log.tokens / log.observations.length;
const size = (s: string) => s.length * perChar;

// As the app splits: newest third of 18K kept, the rest is older; the part is the oldest blocks up to 10K.
const blocks = log.observations.split(/\n{2,}/);
let head = blocks.length;
let kept = 0;
while (head > 1 && kept + size(blocks[head - 1]!) <= 6_000)
  kept += size(blocks[--head]!);
const olderTokens = blocks.slice(0, head).reduce((s, b) => s + size(b), 0);
let fits = 0;
let read = 0;
while (
  fits < head &&
  (process.env.WHOLE || read + size(blocks[fits]!) <= 10_000)
)
  read += size(blocks[fits++]!);
const part = blocks.slice(0, fits).join('\n\n');
const partTokens = Math.round(size(part));
const share = Math.min(0.7, Math.max(0.2, (18_000 - kept) / olderTokens));

const RULES = `
- When a fact was updated or a result was re-measured, keep both the old and new values with their times and say which is current
- Prefer many short factual lines over prose summaries. Do not replace facts with generalities like "ran benchmarks"`;

const LEVEL_1 = `\n\n## COMPRESSION REQUIRED\n\nPlease re-process with slightly more compression:\n- Towards the beginning, condense more observations into higher-level reflections\n- Closer to the end, retain more fine details (recent context matters more)\n- Combine related items more aggressively but do not lose important specific details\n- Combine repeated similar tool calls into a single line describing what was explored/changed and the outcome\n- Preserve ✅ completion markers and the outcome they record\n\nAim for a 8/10 detail level.`;

const memory = {...log, observations: part, tokens: partTokens};
const FLOOR = process.env.FLOOR
  ? `\n\nKeep it to at least ${Math.round(share * 100)}% of the current length: a shorter reflection has lost specifics. Shorten by merging and rewording, not by leaving things out.`
  : '';

const [system, prompt] =
  variant === 'ours'
    ? [
        REFLECTOR_SYSTEM + (process.env.RULES ? RULES : ''),
        reflectorPrompt(memory, {share, older: true}) + FLOOR,
      ]
    : [
        REFLECTOR_SYSTEM + RULES,
        `## Observations\n\n${part}\n\n---\n\n## Your Task\n\nRewrite these observations as your reflection, a refined, condensed version, in the format in your instructions. These are the oldest observations: the most recent ones are kept as they are and follow your reflection, so end where these end.${LEVEL_1}`,
      ];

const started = Date.now();
const stream = streamText({
  model: createAnthropic({apiKey})('claude-haiku-5-5'),
  system,
  prompt,
  maxOutputTokens: partTokens + 2_000 + (process.env.THINK ? 8_000 : 0),
  ...(process.env.THINK && {
    providerOptions: {
      anthropic: {thinking: {type: 'adaptive'}, effort: process.env.THINK},
    },
  }),
});

const raw = await stream.text;
if (process.env.RAW) writeFileSync(process.env.RAW, raw);
const out = parseOutput(raw);
const usage = await stream.usage;
const dir = `/tmp/reval${process.env.WHOLE ? '-whole' : ''}/${thread.slice(0, 8)}`;
mkdirSync(dir, {recursive: true});
writeFileSync(`${dir}/part.md`, part);
const name = `${variant}${process.env.THINK ? `+think-${process.env.THINK}` : ''}${process.env.FLOOR ? '+floor' : ''}${process.env.RULES ? '+rules' : ''}`;
writeFileSync(`${dir}/${name}-t${temp}-${tag}.md`, out.observations);
writeFileSync(
  `${dir}/${name}-t${temp}-${tag}.json`,
  JSON.stringify({
    reasoningTokens: usage.outputTokenDetails?.reasoningTokens,
    partTokens,
    share,
    outTokens: Math.round(size(out.observations)),
    outputTokens: usage.outputTokens,
    s: (Date.now() - started) / 1000,
    finish: await stream.finishReason,
  }),
);

console.log(
  `${thread.slice(0, 8)} ${name} t${temp} ${tag}: ${partTokens} -> ${Math.round(size(out.observations))} (${Math.round((100 * size(out.observations)) / partTokens)}%) in ${((Date.now() - started) / 1000).toFixed(0)}s, asked ${share.toFixed(2)}`,
);
