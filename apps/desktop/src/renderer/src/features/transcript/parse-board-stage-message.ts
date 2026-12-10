import type {MessageIntent} from '@n8n-loop/protocol';
import {DEFAULT_BOARD_STAGES} from '@n8n-loop/protocol/host-api/board';

export interface BoardStageMessageInfo {
  stageName: string;
  fromStageName?: string;
  sentBack: boolean;
  reason?: string;
  /** The user's task prompt when a new card is created on the board, separate from stage boilerplate. */
  userPrompt?: string;
  /** The stage instructions appended after the board header or user prompt, if any. */
  prompt: string;
}

const MOVED_RE = /^\[Board: moved to (.+)\](?:\r?\n|$)\s*/;
const SENT_BACK_RE = /^\[Board: sent back from (.+?) to (.+)\](?:\r?\n|$)\s*/;
const REASON_LABEL_RE = /^Reason:\s*/;
const REASON_BLOCK_RE = /^Reason:\s*([\s\S]*?)(?:\r?\n\r?\n|$)/;
const STAGE_BOTS_FOOTER_RE =
  /^(?:\r?\n\r?\n)When you finish your work for (.+?), end your turn without calling loop_board move yet so the stage bots can review it\. After they check in, address any relevant feedback \(or skip what is not\) and move to the next stage\.$/;

const TRAILING_STAGE_BOTS_FOOTER_RE =
  /(?:\r?\n\r?\n)(When you finish your work for (.+?), end your turn without calling loop_board move yet so the stage bots can review it\. After they check in, address any relevant feedback \(or skip what is not\) and move to the next stage\.)$/;

function stripExactHeader(rest: string, header: string): string | null {
  if (!rest.startsWith(header)) return null;
  const after = rest.slice(header.length);
  if (after.length > 0 && !/^\s/.test(after)) return null;

  return after.replace(/^\s*/, '');
}

function parseLegacyBoardTaskMessage(
  trimmed: string,
): BoardStageMessageInfo | null {
  for (const stage of DEFAULT_BOARD_STAGES) {
    const stagePrompt = stage.prompt.trim();
    if (!stagePrompt) continue;

    // Match `<userPrompt>\n\n<stage.prompt>` optionally followed by the stage-bots review footer.
    for (const sep of ['\n\n', '\r\n\r\n']) {
      const needle = `${sep}${stagePrompt}`;
      const idx = trimmed.indexOf(needle);
      if (idx <= 0) continue;

      const userPrompt = trimmed.slice(0, idx).trim();
      if (!userPrompt) continue;

      const afterStagePrompt = trimmed.slice(idx + needle.length);

      if (afterStagePrompt.length === 0) {
        return {
          stageName: stage.name,
          sentBack: false,
          userPrompt,
          prompt: stagePrompt,
        };
      }

      const footerMatch = STAGE_BOTS_FOOTER_RE.exec(afterStagePrompt);

      if (footerMatch && footerMatch[1] === stage.name) {
        return {
          stageName: stage.name,
          sentBack: false,
          userPrompt,
          prompt: trimmed.slice(idx + sep.length).trim(),
        };
      }
    }
  }

  const botsOnlyMatch = TRAILING_STAGE_BOTS_FOOTER_RE.exec(trimmed);

  if (botsOnlyMatch && botsOnlyMatch.index > 0) {
    const userPrompt = trimmed.slice(0, botsOnlyMatch.index).trim();
    const stageName = botsOnlyMatch[2]?.trim();

    if (userPrompt && stageName) {
      return {
        stageName,
        sentBack: false,
        userPrompt,
        prompt: botsOnlyMatch[1]!.trim(),
      };
    }
  }

  return null;
}

function stripReason(
  rest: string,
  expectedReason?: string,
): {reason?: string; rest: string} {
  const labelMatch = REASON_LABEL_RE.exec(rest);
  if (!labelMatch) return {rest};

  const trimmedExpected = expectedReason?.trim();

  if (trimmedExpected) {
    const afterLabel = rest.slice(labelMatch[0].length);

    if (afterLabel.startsWith(trimmedExpected)) {
      return {
        reason: trimmedExpected,
        rest: afterLabel.slice(trimmedExpected.length).replace(/^\s*/, ''),
      };
    }
  }

  const blockMatch = REASON_BLOCK_RE.exec(rest);

  if (blockMatch) {
    const parsed = blockMatch[1]?.trim();

    return {
      reason: parsed || undefined,
      rest: rest.slice(blockMatch[0].length).replace(/^\s*/, ''),
    };
  }

  return {rest};
}

/**
 * Extracts structured board-stage transition metadata from either a `board` message intent
 * or a legacy `[Board: moved to …]` / `[Board: sent back from … to …]` message text.
 */
export function parseBoardStageMessage(
  text: string,
  intent?: MessageIntent,
): BoardStageMessageInfo | null {
  if (intent && intent.kind !== 'board') return null;

  const trimmed = text.trim();

  if (intent?.kind === 'board') {
    const userPrompt = intent.userPrompt?.trim() || undefined;

    if (userPrompt) {
      const stripped = stripExactHeader(trimmed, userPrompt);

      return {
        stageName: intent.stageName,
        fromStageName: intent.fromStageName,
        sentBack: false,
        userPrompt,
        prompt: (stripped ?? '').trim(),
      };
    }

    let rest = trimmed;
    let parsedFromStageName: string | undefined;
    let parsedSentBack = false;

    const exactHeaders: string[] = [];

    if (intent.sentBack && intent.fromStageName) {
      exactHeaders.push(
        `[Board: sent back from ${intent.fromStageName} to ${intent.stageName}]`,
      );
    }

    exactHeaders.push(`[Board: moved to ${intent.stageName}]`);

    let strippedHeader = false;

    for (const header of exactHeaders) {
      const stripped = stripExactHeader(rest, header);

      if (stripped !== null) {
        rest = stripped;
        strippedHeader = true;
        break;
      }
    }

    if (!strippedHeader) {
      const sentBackMatch = SENT_BACK_RE.exec(rest);

      if (sentBackMatch) {
        parsedSentBack = true;
        parsedFromStageName = sentBackMatch[1]?.trim();
        rest = rest.slice(sentBackMatch[0].length);
      } else {
        const movedMatch = MOVED_RE.exec(rest);

        if (movedMatch) {
          rest = rest.slice(movedMatch[0].length);
        }
      }
    }

    const sentBack = Boolean(intent.sentBack ?? parsedSentBack);
    let parsedReason: string | undefined;

    if (sentBack || intent.reason) {
      const stripped = stripReason(rest, intent.reason);
      parsedReason = stripped.reason;
      rest = stripped.rest;
    }

    return {
      stageName: intent.stageName,
      fromStageName: intent.fromStageName ?? parsedFromStageName,
      sentBack,
      reason: intent.reason ?? parsedReason,
      prompt: rest.trim(),
    };
  }

  const sentBackMatch = SENT_BACK_RE.exec(trimmed);

  if (sentBackMatch) {
    const fromStageName = sentBackMatch[1]?.trim();
    const stageName = sentBackMatch[2]?.trim();

    if (!stageName) return null;

    const {reason, rest} = stripReason(trimmed.slice(sentBackMatch[0].length));

    return {
      stageName,
      fromStageName,
      sentBack: true,
      reason,
      prompt: rest.trim(),
    };
  }

  const movedMatch = MOVED_RE.exec(trimmed);

  if (movedMatch) {
    const stageName = movedMatch[1]?.trim();
    if (!stageName) return null;

    return {
      stageName,
      sentBack: false,
      prompt: trimmed.slice(movedMatch[0].length).trim(),
    };
  }

  return parseLegacyBoardTaskMessage(trimmed);
}
