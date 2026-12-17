import type {VoiceAppSnapshot} from './voice-types';

export interface RealtimeFunctionTool {
  type: 'function';
  name: string;
  description: string;
  parameters: {
    type: 'object';
    properties: Record<string, unknown>;
    required?: string[];
  };
}

export const VOICE_TOOLS: RealtimeFunctionTool[] = [
  {
    type: 'function',
    name: 'get_app_state',
    description:
      'Get the latest live state of n8n Loop (active thread, projects, running/waiting threads, pending approvals or questions, bots, open view, and model).',
    parameters: {type: 'object', properties: {}},
  },
  {
    type: 'function',
    name: 'switch_thread',
    description:
      'Switch to an existing thread by ID or title, or jump to the next thread waiting on the user.',
    parameters: {
      type: 'object',
      properties: {
        thread_id: {type: 'string', description: 'Exact thread ID if known.'},
        query: {
          type: 'string',
          description: 'Partial thread title or keywords to match.',
        },
        waiting: {
          type: 'boolean',
          description:
            'If true, jump to the most recent thread waiting for user input or approval.',
        },
      },
    },
  },
  {
    type: 'function',
    name: 'new_thread',
    description:
      'Start a new thread in the current project or a named project, optionally in a fresh git worktree, and optionally send an initial prompt right away.',
    parameters: {
      type: 'object',
      properties: {
        project: {
          type: 'string',
          description: 'Project ID or name. Defaults to the active project.',
        },
        fresh_worktree: {
          type: 'boolean',
          description: 'Create a fresh git worktree for this thread.',
        },
        prompt: {
          type: 'string',
          description:
            'Initial message/task to send immediately after opening the new thread.',
        },
      },
    },
  },
  {
    type: 'function',
    name: 'new_worktree',
    description:
      'Open the New Worktree dialog for the current or named project.',
    parameters: {
      type: 'object',
      properties: {
        project: {
          type: 'string',
          description: 'Project ID or name. Defaults to the active project.',
        },
      },
    },
  },
  {
    type: 'function',
    name: 'switch_project',
    description: 'Switch to a different project/workspace by ID or name.',
    parameters: {
      type: 'object',
      properties: {
        project: {
          type: 'string',
          description: 'Project ID or name to switch to.',
        },
      },
      required: ['project'],
    },
  },
  {
    type: 'function',
    name: 'send_message',
    description:
      'Send a message or prompt to the active thread (or a specific thread). If the thread is already running, it steers or queues the message.',
    parameters: {
      type: 'object',
      properties: {
        text: {
          type: 'string',
          description: 'The exact message or task prompt to send.',
        },
        thread: {
          type: 'string',
          description:
            'Optional thread ID or title. Omit to send to the currently open thread.',
        },
        mode: {
          type: 'string',
          enum: ['steer', 'queue'],
          description:
            'When the thread is already running: steer redirects it now, queue waits until the turn finishes.',
        },
      },
      required: ['text'],
    },
  },
  {
    type: 'function',
    name: 'stop_turn',
    description:
      'Immediately interrupt/cancel the currently running agent turn in the active thread.',
    parameters: {type: 'object', properties: {}},
  },
  {
    type: 'function',
    name: 'respond_to_approval',
    description:
      'Approve or reject the currently pending tool approval or proposal card in the active thread.',
    parameters: {
      type: 'object',
      properties: {
        approved: {
          type: 'boolean',
          description: 'True to approve, false to reject/deny.',
        },
        note: {
          type: 'string',
          description: 'Optional note or reason to include with the decision.',
        },
        remember: {
          type: 'boolean',
          description: 'If true, remember this approval rule when supported.',
        },
      },
      required: ['approved'],
    },
  },
  {
    type: 'function',
    name: 'answer_question',
    description:
      'Answer or skip a pending ask_user question card in the active thread.',
    parameters: {
      type: 'object',
      properties: {
        answers: {
          type: 'array',
          description: 'Answers corresponding to each question on the card.',
          items: {},
        },
        skip: {
          type: 'boolean',
          description: 'If true, skip the question card.',
        },
      },
    },
  },
  {
    type: 'function',
    name: 'navigate_view',
    description:
      'Navigate to a main Loop view or cover page (conversation, changes/diff, context, board, overview, bots, memory, settings, usage).',
    parameters: {
      type: 'object',
      properties: {
        view: {
          type: 'string',
          enum: [
            'conversation',
            'changes',
            'context',
            'board',
            'overview',
            'bots',
            'memory',
            'settings',
            'usage',
          ],
        },
        settings_tab: {
          type: 'string',
          enum: [
            'general',
            'models',
            'mcp',
            'skills',
            'integrations',
            'account',
            'about',
          ],
        },
        project: {
          type: 'string',
          description:
            'Optional project name/ID when opening board or overview.',
        },
      },
      required: ['view'],
    },
  },
  {
    type: 'function',
    name: 'control_ui',
    description:
      'Control Loop UI panels and tabs: toggle sidebar, open/toggle terminal, open a URL in the built-in browser tab, close current tab, toggle right panel, switch right panel tab, open a file, or open command palette.',
    parameters: {
      type: 'object',
      properties: {
        action: {
          type: 'string',
          enum: [
            'toggle_sidebar',
            'toggle_terminal',
            'open_terminal',
            'open_browser',
            'close_tab',
            'toggle_panel',
            'set_panel_tab',
            'open_file',
            'open_command_palette',
          ],
        },
        url: {
          type: 'string',
          description: 'URL to open when action is open_browser.',
        },
        path: {
          type: 'string',
          description:
            'File path relative to project when action is open_file.',
        },
        panel_tab: {
          type: 'string',
          enum: [
            'changes',
            'files',
            'agents',
            'ports',
            'scripts',
            'schedules',
            'issue',
          ],
        },
      },
      required: ['action'],
    },
  },
  {
    type: 'function',
    name: 'open_bot',
    description:
      'Open a specific Loop bot conversation by name or ID, and optionally send it a message.',
    parameters: {
      type: 'object',
      properties: {
        bot: {type: 'string', description: 'Bot name or ID.'},
        message: {
          type: 'string',
          description: 'Optional message to send to the bot after opening it.',
        },
      },
      required: ['bot'],
    },
  },
  {
    type: 'function',
    name: 'set_model',
    description:
      'Switch the active AI model and/or reasoning effort level for Loop.',
    parameters: {
      type: 'object',
      properties: {
        model: {type: 'string', description: 'Model ID or partial name.'},
        effort: {
          type: 'string',
          description: 'Reasoning effort level (low, medium, high, max).',
        },
      },
    },
  },
  {
    type: 'function',
    name: 'end_voice_session',
    description:
      'Stop and close the realtime voice control session when the user says to stop listening, close voice, or goodbye.',
    parameters: {type: 'object', properties: {}},
  },
];

export function buildVoiceInstructions(snapshot: VoiceAppSnapshot): string {
  const waitingThreads = snapshot.threads.filter(t => t.status === 'waiting');
  const recentThreads = snapshot.threads.slice(0, 18);

  const threadsBlock =
    recentThreads.length > 0
      ? recentThreads
          .map(t => {
            const flags = [t.unread ? 'unread' : '', t.failed ? 'failed' : '']
              .filter(Boolean)
              .join(', ');

            return `- [${t.id}] "${t.title}" (project: ${t.projectName}, status: ${t.status}${flags ? `, ${flags}` : ''})`;
          })
          .join('\n')
      : '(none)';

  const projectsBlock =
    snapshot.projects.length > 0
      ? snapshot.projects.map(p => `- [${p.id}] ${p.name}`).join('\n')
      : '(none)';

  const botsBlock =
    snapshot.bots.length > 0
      ? snapshot.bots.map(b => `- [${b.id}] ${b.name} (${b.status})`).join('\n')
      : '(none)';

  const modelsBlock =
    snapshot.models.length > 0
      ? snapshot.models
          .slice(0, 15)
          .map(m => {
            const eff = m.efforts?.length
              ? ` (efforts: ${m.efforts.join('/')})`
              : '';

            return `- [${m.id}] ${m.name}${eff}`;
          })
          .join('\n')
      : '(none)';

  let pendingBlock = 'None';

  if (snapshot.pendingApproval) {
    const p = snapshot.pendingApproval;
    pendingBlock = `Pending ${p.kind} (${p.id}): ${p.summary}`;

    if (p.questions?.length) {
      const qs = p.questions
        .map(
          (q, i) =>
            `${i + 1}. "${q.prompt}" (${q.type}${q.options ? `: ${q.options.join(', ')}` : ''}` +
            ')',
        )
        .join(' | ');

      pendingBlock += `\nQuestions: ${qs}`;
    }
  }

  return [
    'You are the ultra-fast realtime voice controller built into n8n Loop (a macOS desktop app for AI coding and work agents).',
    '',
    "Your job: turn the user's spoken commands into immediate tool calls that control Loop.",
    '',
    'Rules:',
    '- Act immediately via tool calls. Never narrate before calling a tool.',
    '- After tools complete, keep confirmations ultra-short (3 to 8 words max, e.g. "Switched to voice memo." or "Sent."). Do not use em dashes.',
    '- If the user dictates a task or prompt for the agent, call send_message with their clean, well-formed prompt.',
    '- If the user says approve, allow, yes, go ahead, or reject/deny while a pending approval exists, call respond_to_approval immediately.',
    '- If the user asks what is waiting or to jump to the waiting thread, use switch_thread(waiting: true) or summarize concisely.',
    '- If the user asks to stop listening, close voice, or dismiss, call end_voice_session.',
    '- Chain tool calls when natural (for example, switch_thread then send_message, or new_thread with prompt).',
    '',
    'Live Loop state:',
    `- Active project: ${snapshot.activeProjectName ?? 'none'} (${snapshot.activeProjectId ?? 'none'})`,
    `- Active thread: ${snapshot.activeThreadTitle ?? 'new draft'} (${snapshot.activeThreadId ?? 'draft'}, running: ${snapshot.activeThreadRunning})`,
    `- Active view: ${snapshot.activeView} (sidebar: ${snapshot.sidebarOpen ? 'open' : 'closed'}, panel: ${snapshot.panelOpen ? snapshot.panelTab : 'closed'})`,
    `- Model: ${snapshot.modelName ?? snapshot.modelId ?? 'default'} (effort: ${snapshot.effort ?? 'default'})`,
    `- Waiting threads count: ${waitingThreads.length}`,
    `- Pending approval/question: ${pendingBlock}`,
    '',
    'Projects:',
    projectsBlock,
    '',
    'Recent threads:',
    threadsBlock,
    '',
    'Bots:',
    botsBlock,
    '',
    'Models:',
    modelsBlock,
  ].join('\n');
}
