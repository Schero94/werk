import {appendFileSync} from 'node:fs';
import {join} from 'node:path';

import {app} from 'electron';

/**
 * Records how long each startup stage takes, from process launch, and appends one line per launch to
 * `<userData>/startup.log`. Lets a slow launch on someone's machine be broken down without a profiler.
 */
const launchedAt = Date.now() - process.uptime() * 1000;
const marks: string[] = [];
let written = false;

export function elapsedMs(): number {
  return Math.round(Date.now() - launchedAt);
}

export function mark(stage: string): void {
  if (written) return;
  marks.push(`${stage}=${elapsedMs()}ms`);
}

/**
 * Samples the main process's event loop for `ms`: a synchronous call (reading every thread, say) stalls it, and the
 * renderer waits that long for any answer. Records the total and worst stall, then finishes.
 */
export function finishAfterLoopProbe(ms: number): void {
  const tick = 20;
  let last = Date.now();
  let blocked = 0;
  let worst = 0;
  const probe = setInterval(() => {
    const now = Date.now();
    const lag = now - last - tick;

    if (lag > 10) {
      blocked += lag;
      worst = Math.max(worst, lag);
    }

    last = now;
  }, tick);

  setTimeout(() => {
    clearInterval(probe);
    mark(`main-blocked=${blocked}ms worst-stall=${worst}ms probe-end`);
    finish('done');
  }, ms);
}

/** Records the last stage and writes the line; later marks are ignored. */
function finish(stage: string): void {
  if (written) return;
  mark(stage);
  written = true;

  try {
    appendFileSync(
      join(app.getPath('userData'), 'startup.log'),
      `${new Date().toISOString()} v${app.getVersion()}${app.isPackaged ? '' : ' dev'} ${marks.join(' ')}\n`,
    );
  } catch {}
}
