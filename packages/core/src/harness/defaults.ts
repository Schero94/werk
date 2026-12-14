import {DEFAULT_MAX_IMAGES} from '../intelligence/attachments.ts';

/**
 * How the agent harness runs when nothing says otherwise. The desktop app's settings start from these and the CLI uses
 * them as its flag defaults, so both run the same harness the same way.
 */
export const HARNESS_DEFAULTS = {
  /** Model calls per user turn. */
  maxSteps: 200,
  /** Model calls one subagent run may make before it stops, to be resumed if needed. */
  subagentMaxSteps: 200,
  /** How long one subagent run may take before it stops, to be resumed if needed. */
  subagentTimeoutMinutes: 10,
  /** Subagents running at once; more wait for a free slot. */
  subagentMaxConcurrent: 4,
  /** Images and PDFs one request may carry. */
  maxImages: DEFAULT_MAX_IMAGES,
} as const;

/** The subagent limits a harness passes to `agentTools`. */
export interface SubagentLimits {
  subagentMaxSteps: number;
  subagentTimeoutMinutes: number;
  subagentMaxConcurrent: number;
}

/** `agentTools` options from the harness's subagent limits. */
export function subagentLimits(limits: SubagentLimits): {
  maxSteps: number;
  timeoutMs: number;
  maxConcurrent: number;
} {
  return {
    maxSteps: limits.subagentMaxSteps,
    timeoutMs: limits.subagentTimeoutMinutes * 60_000,
    maxConcurrent: limits.subagentMaxConcurrent,
  };
}
