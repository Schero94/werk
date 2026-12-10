import type {MessageIntent} from '@n8n-loop/protocol';

export interface BoardStageMessageInfo {
  stageName: string;
  fromStageName?: string;
  sentBack: boolean;
  reason?: string;
  /** The stage instructions appended after the board header, if any. */
  prompt: string;
}

const MOVED_RE = /^\[Board: moved to (.+)\](?:\r?\n|$)\s*/;
const SENT_BACK_RE = /^\[Board: sent back from (.+?) to (.+)\](?:\r?\n|$)\s*/;
const REASON_LABEL_RE = /^Reason:\s*/;
const REASON_BLOCK_RE = /^Reason:\s*([\s\S]*?)(?:\r?\n\r?\n|$)/;

function stripExactHeader(rest: string, header: string): string | null {
  if (!rest.startsWith(header)) return null;
  const after = rest.slice(header.length);
  if (after.length > 0 && !/^\s/.test(after)) return null;

  return after.replace(/^\s*/, '');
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

  return null;
}
