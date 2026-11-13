import type {AppContext} from '../app-context';
import type {Handlers} from '../dispatcher';

/** Rebuilds every session, so they pick up the changed tools with their next message. MCP servers are shared by every project. */
export function invalidateSessions(ctx: AppContext): void {
  ctx.threads.invalidateAll();
}

export function mcpHandlers(
  ctx: AppContext,
): Pick<Handlers, 'mcp' | 'mcpCatalog'> {
  return {
    async mcpCatalog(query) {
      return ctx.mcp.catalog(query);
    },
    async mcp(req) {
      const invalidate = () => invalidateSessions(ctx);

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
