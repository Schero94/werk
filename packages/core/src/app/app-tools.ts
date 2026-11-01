import {APP_TOOLS} from '@rokura/protocol';

import type {ToolProvider} from '../setup/providers.ts';
import type {Tool} from '../tools/define-tool.ts';
import type {Tools} from '../tools/registry.ts';
import type {ToolNamespace} from '../tools/tool-catalog.ts';
import {type SettingsAppToolOptions, settingsAppTool} from './settings-tool.ts';

/** The namespace of the tool catalog holding Rokura's own deferred tools. */
const ROKURA_NAMESPACE = 'rokura';

/** The domains of Rokura's setup a host lets the agent manage, each with what its tool needs. */
export interface AppToolsOptions {
  /** The tool that manages MCP servers, e.g. `mcpAppTool` from @rokura/mcp. Core doesn't know MCP itself. */
  mcp?: Tool;
  /** Only for hosts that keep settings, such as the desktop app. */
  settings?: SettingsAppToolOptions;
}

/**
 * The tools that let the agent manage Rokura itself, and what the system prompt says about them. The MCP tool is
 * always loaded, since connecting a service comes up often; the settings tool is deferred to the tool catalog.
 */
export function appTools(opts: AppToolsOptions): ToolProvider {
  const tools: Tools = {};
  const deferred: Tools = {};
  if (opts.mcp) tools[APP_TOOLS.mcp] = opts.mcp;
  if (opts.settings)
    deferred[APP_TOOLS.settings] = settingsAppTool(opts.settings);
  if (!opts.mcp && !opts.settings) return {tools};
  const where = [
    ...(opts.mcp ? [APP_TOOLS.mcp] : []),
    ...(opts.settings
      ? [
          `${APP_TOOLS.settings} (in the tool catalog's ${ROKURA_NAMESPACE} namespace)`,
        ]
      : []),
  ];

  const body = [
    `You run inside Rokura. To check or change its setup, use ${where.join(' and ')}: changes are shown to the user as a card they approve. Don't edit Rokura's config files (such as .rokura/mcp.json or ~/.rokura/mcp.json) by hand, and never ask the user to paste API keys or tokens into the chat; the card asks for them and keeps them on this computer.`,
    ...(opts.mcp
      ? [
          `When the user asks to connect a service, search ${APP_TOOLS.mcp}'s catalog first and add the entry from it; only research a server's config yourself when the catalog doesn't have it.`,
        ]
      : []),
  ].join('\n');

  const namespace: ToolNamespace = {
    name: ROKURA_NAMESPACE,
    summary:
      "Rokura's settings: this thread's model, reasoning effort, approval policy, enabled models and API keys",
    tools: deferred,
  };

  return {
    tools,
    ...(Object.keys(deferred).length ? {deferred: [namespace]} : {}),
    sections: [{slot: 'app', title: "Rokura's own setup", body}],
  };
}
