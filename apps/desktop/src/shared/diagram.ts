import { z } from "zod";

/** The tool that draws a structured diagram (architecture, data flow, a request's path) in the transcript. */
export const SHOW_DIAGRAM = "show_diagram";

const id = z.string().min(1).max(60);

const node = z.object({
  id: id.describe("Unique across the diagram; edges refer to it."),
  name: z.string().min(1).max(60),
  path: z.string().max(200).optional().describe("File or folder, e.g. src/main/app-context.ts:140."),
  note: z.string().max(400).optional().describe("One or two sentences: what it does."),
  size: z.string().max(40).optional().describe('A short figure shown under the name, e.g. "260 lines".'),
});

const group = z.object({
  id,
  name: z.string().min(1).max(60),
  note: z.string().max(200).optional().describe("A line under the name, e.g. what runs there."),
  nodes: z.array(node).min(1).max(16),
});

const edge = z.object({
  from: id,
  to: id,
  label: z.string().max(80).optional(),
  issue: z.boolean().optional().describe("A problem, e.g. a cycle or a backwards dependency; drawn in red."),
});

const finding = z.object({
  title: z.string().min(1).max(100),
  where: z.string().max(200).optional(),
  body: z.string().max(600),
});

const step = z.object({
  group: id.describe("The group (lane) this step happens in."),
  title: z.string().min(1).max(80),
  where: z.string().max(200).optional(),
  detail: z.string().max(400).optional(),
  emits: z.string().max(80).optional().describe("An event or message this step sends, if any."),
});

const list = z.object({
  name: z.string().min(1).max(80),
  note: z.string().max(200).optional(),
  items: z.array(z.string().max(80)).max(120),
});

export const diagramSchema = z.object({
  title: z.string().min(1).max(100),
  summary: z.string().max(400).optional().describe("One or two sentences shown under the title."),
  groups: z
    .array(group)
    .min(1)
    .max(8)
    .describe("Layers, processes or packages, top to bottom, each holding its nodes. Also the lanes of the steps."),
  edges: z.array(edge).max(120).optional().describe("Who calls or depends on whom. Shown when a node is selected."),
  findings: z.array(finding).max(12).optional().describe("Problems worth fixing, e.g. cycles or hot spots."),
  steps: z
    .array(step)
    .max(40)
    .optional()
    .describe("One flow traced step by step across the groups, e.g. a request from the UI to the database and back."),
  lists: z
    .array(list)
    .max(24)
    .optional()
    .describe("Inventories worth seeing at a glance, e.g. API routes or events by domain."),
});

export type Diagram = z.infer<typeof diagramSchema>;

/** A shown diagram's input, as the transcript stored it, or null when it doesn't parse. */
export function parseDiagram(input: unknown): Diagram | null {
  const r = diagramSchema.safeParse(input);
  return r.success ? r.data : null;
}

/** Edges whose ends aren't nodes, which the tool rejects so the agent can fix them. */
export function danglingRefs(d: Diagram): string[] {
  const nodes = new Set(d.groups.flatMap((g) => g.nodes.map((n) => n.id)));
  const groups = new Set(d.groups.map((g) => g.id));
  return [
    ...(d.edges ?? []).flatMap((e) => [e.from, e.to].filter((x) => !nodes.has(x)).map((x) => `edge → ${x}`)),
    ...(d.steps ?? []).filter((s) => !groups.has(s.group)).map((s) => `step "${s.title}" → group ${s.group}`),
  ];
}
