import type {ToolNamespace} from '../../../src/control/capabilities/tools/tool-catalog.ts';

export interface GradeCheck {
  name: string;
  passed: boolean;
  detail: string;
}

export interface GradeResult {
  score: number; // 0..100
  passed: number;
  total: number;
  checks: GradeCheck[];
}

export interface EvalCaseSetup {
  id: string;
  name: string;
  workspaceDir: string;
  contextWindow: number;
  turns: readonly string[];
  namespaces?: readonly ToolNamespace[];
  grade: (
    replies: readonly string[],
    workspaceDir: string,
  ) => Promise<GradeResult>;
  cleanup?: () => Promise<void>;
}

export interface CompactionRecord {
  phase: string;
  turn: number;
  atMs: number;
  durationMs?: number;
  tokensBefore?: number;
  tokensAfter?: number;
  reason?: string;
}

export interface CaseMetrics {
  caseId: string;
  variant: string;
  modelId: string;
  memoryModelId: string;
  wallMs: number;
  turnMs: number[];
  steps: number;
  toolCalls: number;
  toolCallsByName: Record<string, number>;
  llmMs: number;
  toolMs: number;
  compactionsObserved: number;
  compactionsResumed: number;
  compactionsReflected: number;
  compactionsFailed: number;
  compactionEvents: CompactionRecord[];
  mainTokens: {
    input: number;
    cacheRead: number;
    cacheWrite: number;
    output: number;
    reasoning: number;
  };
  memoryTokens: {
    input: number;
    output: number;
    cacheRead: number;
    cacheWrite: number;
  };
  cacheHitRate: number; // cacheRead / input
  mainCostUsd: number;
  memoryCostUsd: number;
  totalCostUsd: number;
  grade: GradeResult;
  errors: string[];
}
