import { type ExtraTools, fail, ok, toolFromDef } from "@rokura/core";
import { danglingRefs, diagramSchema, SHOW_DIAGRAM } from "../shared/diagram";

const DESCRIPTION = `Draw an interactive diagram in the chat, in the app's own design: groups (layers, processes, packages) of nodes, the edges between them, findings, a step-by-step flow across the groups, and inventories. The user can click nodes to see their connections and play through the steps. You only supply the data.`;

/** Fixed, so it can sit in the system prompt. */
const SECTION = `${SHOW_DIAGRAM} draws an interactive diagram in the chat from data you give it. Use it when the answer is mostly structure, relationships or a sequence: how a system fits together, what depends on what, the path a request takes, an inventory of routes or events. Never draw diagrams in ASCII.
- Explore first and base every node, edge and step on code you read, with file paths, so the diagram can be trusted.
- groups go top to bottom, outermost (UI) first. Keep each to the 4–12 nodes that matter. Put a one-line note on every node.
- edges carry a short label (the call, event or import). Mark problems such as cycles or backwards dependencies with issue: true, and explain them in findings.
- steps trace one concrete flow, each in the group where it happens, with the function and line in where.
- Keep your reply short: what the diagram shows and the few things worth acting on. Don't repeat its contents.
- For something the data can't express, build a page and show it with show_preview instead.`;

export function diagramTools(): ExtraTools {
  const tool = toolFromDef({
    description: DESCRIPTION,
    schema: diagramSchema,
    async run(input) {
      const bad = danglingRefs(input);
      if (bad.length) return fail(`These refer to ids that aren't defined: ${bad.slice(0, 10).join("; ")}.`);
      const nodes = input.groups.reduce((n, g) => n + g.nodes.length, 0);
      return ok(
        `Showing the diagram in the chat: ${input.groups.length} groups, ${nodes} nodes, ${input.edges?.length ?? 0} edges, ${input.steps?.length ?? 0} steps.`,
        input.title,
      );
    },
  });
  return {
    tools: { [SHOW_DIAGRAM]: tool },
    sections: [{ slot: "app", title: "Diagrams", body: SECTION }],
  };
}
