import type {AppContext} from '../app-context';
import type {Handlers} from '../dispatcher';
import {LinkPreviews} from '../link-preview/link-previews';

export function linkPreviewHandlers(
  ctx: AppContext,
): Pick<Handlers, 'linkPreview'> {
  const service = ctx.mcpService;
  // Without the managed MCP service (MCP overridden or off) there are no connected apps to read from.
  if (!service) return {linkPreview: async () => ({state: 'unsupported'})};

  const previews = new LinkPreviews(() => service);

  return {
    linkPreview: url => previews.get(url),
  };
}
