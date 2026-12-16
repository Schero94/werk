import type {
  ClientMsg,
  PendingAction,
  PermissionRule,
} from '@n8n-loop/protocol';

import {cardAsks} from './bot-handoff';
import {
  type TelegramInlineKeyboardButton,
  escapeTelegramHtml,
  markdownToTelegramHtml,
} from './telegram-format';

const MAX_CODE_PREVIEW_CHARS = 700;
const MAX_BUTTON_TEXT_CHARS = 36;
const CALLBACK_PREFIX = 'ap:';

export interface TelegramApprovalCard {
  html: string;
  buttons: TelegramInlineKeyboardButton[][];
}

export interface ParsedTelegramCallback {
  token: string;
  code: string;
}

export interface TelegramApprovalResolution {
  msg: Extract<ClientMsg, {type: 'approval.respond'}>;
  statusLabel: string;
}

function truncateText(text: string, maxLen: number): string {
  const trimmed = text.trim();
  if (trimmed.length <= maxLen) return trimmed;

  return `${trimmed.slice(0, maxLen - 1).trimEnd()}…`;
}

function truncateButtonLabel(label: string): string {
  const clean = label.replace(/\s+/g, ' ').trim();
  if (clean.length <= MAX_BUTTON_TEXT_CHARS) return clean;

  return `${clean.slice(0, MAX_BUTTON_TEXT_CHARS - 1).trimEnd()}…`;
}

function formatJsonPreview(input: unknown): string {
  if (input === undefined || input === null) return '';

  try {
    const raw =
      typeof input === 'string' ? input : JSON.stringify(input, null, 2);

    if (!raw || raw === '{}' || raw === '[]') return '';

    return truncateText(raw, MAX_CODE_PREVIEW_CHARS);
  } catch {
    return '';
  }
}

function formatStandardApprovalButtons(
  token: string,
  hasSuggest: boolean,
): TelegramInlineKeyboardButton[][] {
  const rows: TelegramInlineKeyboardButton[][] = [
    [
      {text: '✅ Approve', callback_data: `${CALLBACK_PREFIX}${token}:y`},
      {text: '❌ Deny', callback_data: `${CALLBACK_PREFIX}${token}:n`},
    ],
  ];

  if (hasSuggest) {
    rows.push([
      {text: '✓ Always allow', callback_data: `${CALLBACK_PREFIX}${token}:a`},
    ]);
  }

  return rows;
}

function formatQuestionCard(
  header: string,
  action: Extract<PendingAction, {kind: 'question'}>,
  token: string,
): TelegramApprovalCard {
  const single = action.questions.length === 1 ? action.questions[0] : null;

  if (single && single.type === 'confirm') {
    const yesLabel = single.labels?.[0] ?? 'Yes';
    const noLabel = single.labels?.[1] ?? 'No';
    const lines = [
      `${header} asks:`,
      `<b>${escapeTelegramHtml(single.prompt)}</b>`,
    ];

    if (single.details) {
      lines.push('', markdownToTelegramHtml(truncateText(single.details, 900)));
    }

    return {
      html: lines.join('\n'),
      buttons: [
        [
          {
            text: `✅ ${truncateButtonLabel(yesLabel)}`,
            callback_data: `${CALLBACK_PREFIX}${token}:q1`,
          },
          {
            text: `❌ ${truncateButtonLabel(noLabel)}`,
            callback_data: `${CALLBACK_PREFIX}${token}:q0`,
          },
        ],
        [{text: '⏭ Skip', callback_data: `${CALLBACK_PREFIX}${token}:qs`}],
      ],
    };
  }

  if (
    single &&
    single.type === 'choice' &&
    !single.multiple &&
    single.options
  ) {
    const lines = [
      `${header} asks:`,
      `<b>${escapeTelegramHtml(single.prompt)}</b>`,
    ];

    if (single.details) {
      lines.push('', markdownToTelegramHtml(truncateText(single.details, 800)));
    }

    lines.push('');

    for (const opt of single.options) {
      const star = single.recommended === opt.label ? ' ★' : '';
      const desc = opt.description
        ? ` — ${escapeTelegramHtml(opt.description)}`
        : '';

      lines.push(`• <b>${escapeTelegramHtml(opt.label)}</b>${star}${desc}`);
    }

    const buttons: TelegramInlineKeyboardButton[][] = [];
    let row: TelegramInlineKeyboardButton[] = [];

    for (let i = 0; i < single.options.length; i += 1) {
      const opt = single.options[i];
      if (!opt) continue;
      const star = single.recommended === opt.label ? '★ ' : '';
      const text = truncateButtonLabel(`${star}${opt.label}`);
      const btn: TelegramInlineKeyboardButton = {
        text,
        callback_data: `${CALLBACK_PREFIX}${token}:c${i}`,
      };

      if (text.length > 18) {
        if (row.length > 0) {
          buttons.push(row);
          row = [];
        }

        buttons.push([btn]);
      } else {
        row.push(btn);

        if (row.length === 2) {
          buttons.push(row);
          row = [];
        }
      }
    }

    if (row.length > 0) buttons.push(row);
    buttons.push([
      {text: '⏭ Skip', callback_data: `${CALLBACK_PREFIX}${token}:qs`},
    ]);

    return {html: lines.join('\n'), buttons};
  }

  const lines = [`${header} has a question:`];

  for (const q of action.questions) {
    lines.push(`• <b>${escapeTelegramHtml(q.prompt)}</b>`);
  }

  lines.push('', '<i>Open n8n Loop to type your answer, or skip below.</i>');

  return {
    html: lines.join('\n'),
    buttons: [
      [{text: '⏭ Skip', callback_data: `${CALLBACK_PREFIX}${token}:qs`}],
    ],
  };
}

/** Formats an `approval.request` action into Telegram HTML and compact inline keyboard buttons. */
export function formatTelegramApprovalCard(params: {
  botName: string;
  threadTitle?: string;
  action: PendingAction;
  suggest?: readonly PermissionRule[];
  token: string;
}): TelegramApprovalCard {
  const {botName, threadTitle, action, suggest, token} = params;
  const escapedBot = `<b>${escapeTelegramHtml(botName)}</b>`;
  const scope = threadTitle
    ? ` (in <i>${escapeTelegramHtml(threadTitle)}</i>)`
    : '';

  const header = `${escapedBot}${scope}`;

  if (action.kind === 'question') {
    return formatQuestionCard(header, action, token);
  }

  const hasSuggest = Boolean(suggest && suggest.length > 0);
  const buttons = formatStandardApprovalButtons(token, hasSuggest);
  const lines = [`🔐 ${header} needs your approval`];

  if (action.kind === 'exec') {
    lines.push(
      action.outsideSandbox
        ? '<b>Run command outside sandbox</b>'
        : '<b>Run command</b>',
    );

    if (action.reason) {
      lines.push(escapeTelegramHtml(action.reason));
    }

    lines.push(
      `<pre><code>${escapeTelegramHtml(truncateText(action.command, MAX_CODE_PREVIEW_CHARS))}</code></pre>`,
    );
  } else if (action.kind === 'write') {
    lines.push(
      `<b>Edit file</b>: <code>${escapeTelegramHtml(action.path)}</code>`,
    );

    if (action.preview.trim()) {
      lines.push(
        `<pre><code>${escapeTelegramHtml(truncateText(action.preview, MAX_CODE_PREVIEW_CHARS))}</code></pre>`,
      );
    }
  } else if (action.kind === 'mcp') {
    lines.push(
      `<b>App action</b>: <b>${escapeTelegramHtml(action.server)}</b> · <code>${escapeTelegramHtml(action.tool)}</code>`,
    );

    if (action.summary) {
      lines.push(escapeTelegramHtml(action.summary));
    }

    const preview = formatJsonPreview(action.input);

    if (preview) {
      lines.push(`<pre><code>${escapeTelegramHtml(preview)}</code></pre>`);
    }
  } else if (action.kind === 'external') {
    lines.push(
      `<b>Access outside workspace</b>: <code>${escapeTelegramHtml(action.directory)}</code>`,
    );

    if (action.path !== action.directory) {
      lines.push(`Path: <code>${escapeTelegramHtml(action.path)}</code>`);
    }
  } else {
    lines.push(escapeTelegramHtml(cardAsks(action)));
  }

  return {html: lines.join('\n'), buttons};
}

/** Parses compact callback_data (`ap:<token>:<code>`). Returns null if unrecognized. */
export function parseTelegramCallbackData(
  data: string | undefined,
): ParsedTelegramCallback | null {
  if (!data || !data.startsWith(CALLBACK_PREFIX)) return null;
  const rest = data.slice(CALLBACK_PREFIX.length);
  const colon = rest.indexOf(':');
  if (colon <= 0 || colon === rest.length - 1) return null;

  return {
    token: rest.slice(0, colon),
    code: rest.slice(colon + 1),
  };
}

/** Maps a callback action code onto the Loop host `approval.respond` ClientMsg and a human-readable decision label. */
export function buildTelegramApprovalResponse(params: {
  requestId: string;
  action: PendingAction;
  suggest?: readonly PermissionRule[];
  code: string;
}): TelegramApprovalResolution | null {
  const {requestId, action, suggest, code} = params;

  if (action.kind === 'question') {
    if (code === 'qs') {
      return {
        msg: {
          type: 'approval.respond',
          requestId,
          decision: 'approve',
          revised: {...action, skipped: true},
        },
        statusLabel: '⏭ Skipped',
      };
    }

    const single = action.questions.length === 1 ? action.questions[0] : null;
    if (!single) return null;

    if (single.type === 'confirm' && (code === 'q1' || code === 'q0')) {
      const yes = code === 'q1';
      const label = single.labels?.[yes ? 0 : 1] ?? (yes ? 'Yes' : 'No');

      return {
        msg: {
          type: 'approval.respond',
          requestId,
          decision: 'approve',
          revised: {...action, answers: [{yes}]},
        },
        statusLabel: `✅ Answered: ${label}`,
      };
    }

    if (single.type === 'choice' && single.options && code.startsWith('c')) {
      const idx = Number.parseInt(code.slice(1), 10);
      const opt = Number.isInteger(idx) ? single.options[idx] : undefined;
      if (!opt) return null;

      return {
        msg: {
          type: 'approval.respond',
          requestId,
          decision: 'approve',
          revised: {...action, answers: [{choices: [opt.label]}]},
        },
        statusLabel: `✅ Selected: ${opt.label}`,
      };
    }

    return null;
  }

  if (code === 'y') {
    return {
      msg: {type: 'approval.respond', requestId, decision: 'approve'},
      statusLabel: '✅ Approved',
    };
  }

  if (code === 'a' && suggest && suggest.length > 0) {
    return {
      msg: {
        type: 'approval.respond',
        requestId,
        decision: 'approve',
        remember: [...suggest],
      },
      statusLabel: '✅ Approved (always allow)',
    };
  }

  if (code === 'n') {
    return {
      msg: {type: 'approval.respond', requestId, decision: 'reject'},
      statusLabel: '❌ Denied',
    };
  }

  return null;
}

/** Formats the final status banner when an approval or question is resolved outside Telegram (e.g. desktop UI or timeout). */
export function externalResolutionLabel(
  action: PendingAction,
  resolved: {approved: boolean; expired?: true; action?: PendingAction},
): string {
  if (resolved.expired) return '⏱ Expired';

  if (action.kind === 'question') {
    if (resolved.action?.kind === 'question' && resolved.action.skipped) {
      return '⏭ Skipped in n8n Loop';
    }

    return resolved.approved ? '✅ Answered in n8n Loop' : 'Closed';
  }

  return resolved.approved
    ? '✅ Approved in n8n Loop'
    : '❌ Denied in n8n Loop';
}
