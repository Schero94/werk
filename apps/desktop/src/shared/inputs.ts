import { ApprovalPolicy, MAX_ATTACHMENTS, MessageIntent, NetworkAccess } from "@rokura/protocol";
import { z } from "zod";
import { MAX_PROJECT_IMAGE_CHARS, PROJECT_COLORS } from "./types";

export { AddModelInput, CredentialInput, CredentialUpdate, ModelUpdate } from "@rokura/protocol";

/**
 * What the renderer may send. The renderer shows untrusted content (agent output),
 * so every call is checked for shape and size in the main process rather than trusted.
 * This module is also bundled into the sandboxed preload, so it can't use Node built-ins.
 */

export const Id = z.string().min(1).max(200);
const text = (max: number) => z.string().max(max);

const isAbsolutePath = (p: string) => p.startsWith("/") || /^[A-Za-z]:[\\/]/.test(p) || p.startsWith("\\\\");

export const SettingsUpdate = z.strictObject({
  policy: ApprovalPolicy.optional(),
  network: NetworkAccess.optional(),
  defaultModelId: Id.optional(),
  /** null goes back to choosing automatically. */
  smallModelId: Id.nullable().optional(),
  subagentModelId: Id.nullable().optional(),
});
export type SettingsUpdate = z.infer<typeof SettingsUpdate>;

/** A new or kept artifact; `id` keeps an existing artifact's identity and name. */
export const ArtifactInput = z.discriminatedUnion("kind", [
  z.strictObject({
    id: Id.optional(),
    kind: z.literal("folder"),
    path: text(4096).refine(isAbsolutePath, "A folder needs an absolute path."),
  }),
]);
export type ArtifactInput = z.infer<typeof ArtifactInput>;

export const MAX_ATTACHMENT_BYTES = 20 * 1024 * 1024;

/** A file to attach: one on disk, which main reads itself, or pasted bytes that have no path. */
export const AttachmentInput = z.union([
  z.strictObject({ path: text(4096).refine(isAbsolutePath, "An attachment needs an absolute path.") }),
  z.strictObject({
    name: text(500),
    mediaType: text(200),
    data: z.instanceof(Uint8Array).refine((d) => d.byteLength <= MAX_ATTACHMENT_BYTES, "The file is over 20 MB."),
  }),
]);
export type AttachmentInput = z.infer<typeof AttachmentInput>;

export const MessageInput = z
  .strictObject({
    text: text(200_000),
    attachments: z.array(AttachmentInput).max(MAX_ATTACHMENTS),
    intent: MessageIntent.optional(),
  })
  .refine((m) => m.text.trim() || m.attachments.length, "A message needs text or an attachment.");
export type MessageInput = z.infer<typeof MessageInput>;

export const ProjectIconInput = z.strictObject({
  glyph: z.string().trim().min(1).max(32),
  color: z.enum(PROJECT_COLORS),
  image: z
    .string()
    .max(MAX_PROJECT_IMAGE_CHARS)
    .regex(/^data:image\/(?:png|jpeg|webp|gif|svg\+xml);base64,[A-Za-z0-9+/]+=*$/, "Not a supported image.")
    .optional(),
});

export const ProjectInput = z.strictObject({
  name: text(200),
  artifacts: z.array(ArtifactInput).max(100),
  /** Omitted keeps the current icon; null goes back to the default. */
  icon: ProjectIconInput.nullable().optional(),
});
export type ProjectInput = z.infer<typeof ProjectInput>;

export const MergeStrategy = z.enum(["merge", "rebase"]);

/** A branch name git would accept for a new branch; checked again by git itself. */
const BranchName = z
  .string()
  .trim()
  .min(1)
  .max(200)
  .regex(/^[\w][\w./-]*$/, "A branch name can use letters, numbers, dots, dashes, underscores and slashes.")
  .refine(
    (n) => !n.includes("..") && !n.endsWith("/") && !n.endsWith(".lock") && !n.endsWith("."),
    "Not a valid branch name.",
  );

export const CreateWorktreeInput = z.strictObject({
  /** Omitted lets Rokura pick one. */
  branch: BranchName.optional(),
  /** The branch to start from; omitted starts from the current one. */
  from: BranchName.optional(),
});
export type CreateWorktreeInput = z.infer<typeof CreateWorktreeInput>;

export const MoveToWorktreeInput = z.strictObject({
  /** The threads that go with the branch; the rest of the current branch's threads stay. */
  threadIds: z.array(Id).max(10_000),
  /** Per repository (by its path), the branch its main checkout is put on, or null to detach; omitted picks one. */
  switchTo: z.record(text(4096), text(255).nullable()).optional(),
});
export type MoveToWorktreeInput = z.infer<typeof MoveToWorktreeInput>;

export const LandWorktreeInput = z.strictObject({
  strategy: MergeStrategy,
  /** Remove the worktree after landing, moving its threads to the current branch. */
  remove: z.boolean(),
});
export type LandWorktreeInput = z.infer<typeof LandWorktreeInput>;

export const RemoveWorktreeInput = z.strictObject({
  /** What happens to the worktree's threads. */
  threads: z.enum(["archive", "current"]),
  /** Remove it even with uncommitted changes. */
  force: z.boolean(),
});
export type RemoveWorktreeInput = z.infer<typeof RemoveWorktreeInput>;
