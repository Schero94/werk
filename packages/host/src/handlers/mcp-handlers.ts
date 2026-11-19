import type {AppContext} from '../app-context';
import type {Handlers} from '../dispatcher';

export function mcpHandlers(
  ctx: Pick<AppContext, 'mcp' | 'threads'>,
): Pick<Handlers, 'mcp' | 'mcpCatalog'> {
  return {
    async mcpCatalog(query) {
      return ctx.mcp.catalog(query);
    },
    async mcp(req) {
      // Every session is rebuilt, so they pick up the changed tools with their next message. MCP servers are shared by every project.
      const invalidate = () => ctx.threads.invalidateAll();

      if (req.type === 'mcp.signIn') {
        // The user finishes in the browser; the view shows progress meanwhile.
        ctx.mcp.signIn(req.name).then(invalidate, () => {});
      } else {
        await ctx.mcp.handle(req);
        if (req.type !== 'mcp.list') invalidate();
      }

      return ctx.mcp.view();
    },
  };
}
