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

/** A checkout of a project: its main one with a null `worktreeId`, or one of its worktrees. */
export const Place = z.strictObject({ projectId: Id, worktreeId: Id.nullable() });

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
  background: z.boolean().optional(),
});

export const ProjectInput = z.strictObject({
  name: text(200),
  artifacts: z.array(ArtifactInput).max(100),
  /** Omitted keeps the current icon; null goes back to the default. */
  icon: ProjectIconInput.nullable().optional(),
  /** Omitted keeps the current setting. */
  warnSharedCommits: z.boolean().optional(),
});
export type ProjectInput = z.infer<typeof ProjectInput>;

/**
 * What a commit does with files other threads changed too: `own` takes only this thread's edits to them (all of a file's
 * changes when they can't be told apart), `all` takes everything in them, `skip` leaves them out.
 */
export const SharedChoice = z.enum(["own", "all", "skip"]);
export type SharedChoice = z.infer<typeof SharedChoice>;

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

/** An existing branch, by name, local or remote (`origin/x`). Never starts with a dash, so git can't read it as an
 * option. */
const ExistingBranch = z
  .string()
  .min(1)
  .max(250)
  .regex(/^[^-\s]\S*$/, "Not a branch name.");

export const CreateWorktreeInput = z
  .strictObject({
    /** A new branch to cut. Omitted lets Rokura pick one. */
    branch: BranchName.optional(),
    /** The branch, local or remote, to cut it from; omitted starts from the current one. */
    from: ExistingBranch.optional(),
    /** An existing branch to open the worktree on instead of cutting a new one. A remote branch (`origin/x`) gets a
     * local branch of the same name that tracks it. */
    existing: ExistingBranch.optional(),
  })
  .refine((i) => !i.existing || (!i.branch && !i.from), "Pick an existing branch or name a new one, not both.");
export type CreateWorktreeInput = z.infer<typeof CreateWorktreeInput>;

export const FolderTargetInput = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("branch"), branch: ExistingBranch }),
  z.strictObject({ kind: z.literal("worktree"), worktreeId: Id }),
]);

export const SetFolderBranchInput = z.strictObject({
  /** Stash the folder's uncommitted changes first; without it, uncommitted changes stop the switch. */
  stash: z.boolean(),
});
export type SetFolderBranchInput = z.infer<typeof SetFolderBranchInput>;

export const MergeWorktreeInput = z.strictObject({
  /** Commit the worktree's uncommitted changes first. */
  commit: z.boolean(),
  /** Switch the main checkout to the default branch first, if it is on another one. */
  switchMain: z.boolean(),
});
export type MergeWorktreeInput = z.infer<typeof MergeWorktreeInput>;

export const MergeCurrentInput = z.strictObject({
  /** Commit the current branch's uncommitted changes first. */
  commit: z.boolean(),
  /** Set aside the default branch's uncommitted changes, when a worktree holds it, and put them back after the merge. */
  setAside: z.boolean(),
});
export type MergeCurrentInput = z.infer<typeof MergeCurrentInput>;

export const SyncInput = z.strictObject({
  strategy: MergeStrategy,
  /** Commit the uncommitted changes first, so a clash with the base can be resolved in place. */
  commit: z.boolean(),
});
export type SyncInput = z.infer<typeof SyncInput>;

export const ResolveConflictInput = z.strictObject({
  /** The checkout's folder, as `ConflictCheckout.path` gives it. */
  checkout: z.string().min(1).max(4096),
  /** The conflicted file, relative to the checkout. */
  path: z.string().min(1).max(4096),
  /** The merged text to save, or one side's whole version of the file (which may be its deletion). */
  resolution: z.discriminatedUnion("kind", [
    z.strictObject({ kind: z.literal("text"), text: z.string().max(10_000_000) }),
    z.strictObject({ kind: z.enum(["mine", "theirs"]) }),
  ]),
});
export type ResolveConflictInput = z.infer<typeof ResolveConflictInput>;

/** A GitHub repository as `owner/name`. */
export const RepoName = z.string().regex(/^[\w.-]{1,100}\/[\w.-]{1,100}$/, "Not a GitHub repository name.");
export const PullNumber = z.number().int().min(1).max(100_000_000);
const PullText = z.string().trim().max(65_000);

export const PullFileRef = z.strictObject({
  path: z.string().min(1).max(4096),
  previousPath: z.string().min(1).max(4096).nullable(),
  status: z.string().max(20),
  /** The commits to read the two sides from. */
  baseSha: z.string().regex(/^[0-9a-f]{40}$/),
  headSha: z.string().regex(/^[0-9a-f]{40}$/),
});
export type PullFileRef = z.infer<typeof PullFileRef>;

export const PullReviewInput = z.strictObject({
  event: z.enum(["COMMENT", "APPROVE", "REQUEST_CHANGES"]),
  body: PullText,
  /** The head commit the comments were written against. */
  commitId: z.string().regex(/^[0-9a-f]{40}$/),
  comments: z
    .array(
      z.strictObject({
        path: z.string().min(1).max(4096),
        side: z.enum(["old", "new"]),
        startLine: z.number().int().min(1),
        endLine: z.number().int().min(1),
        body: PullText.min(1),
      }),
    )
    .max(500),
});
export type PullReviewInput = z.infer<typeof PullReviewInput>;

export const RemoveWorktreeInput = z.strictObject({
  /** What happens to the worktree's threads. */
  threads: z.enum(["archive", "current"]),
  /** Remove it even with uncommitted changes. */
  force: z.boolean(),
});
export type RemoveWorktreeInput = z.infer<typeof RemoveWorktreeInput>;
