import type { CanvasToolCall, QuestionRequest, ToolCall } from "@toonflow/tools-scaffold/runtime";
import type { AgentDeliveryMode, AgentQueue, AgentQueuedMessage } from "./delivery";
export type { AgentDeliveryMode, AgentQueue, AgentQueuedMessage } from "./delivery";

export const agentThinkingLevels = ["off", "minimal", "low", "medium", "high", "xhigh", "max"] as const;
export type AgentThinkingLevel = typeof agentThinkingLevels[number];

export type AgentSchedule =
  | { kind: "once"; at: number }
  | { kind: "interval"; everySeconds: number }
  | { kind: "daily"; time: string; timeZone: string }
  | { kind: "weekly"; time: string; timeZone: string; weekdays: number[] };

export type AgentAutomationInput = {
  name: string; prompt: string; schedule: AgentSchedule; sessionFile?: string;
  providerId: string; modelId: string; thinkingLevel?: AgentThinkingLevel;
};

export type AgentAutomationRun = {
  id: string; startedAt: number; finishedAt?: number; sessionFile?: string;
  status: "running" | "completed" | "failed" | "interrupted" | "cancelled"; error?: string; thinkingLevelNotice?: string;
};

export type AgentAutomation = AgentAutomationInput & {
  id: string; revision: number; enabled: boolean; createdAt: number;
  nextRunAt: number | null; runs: AgentAutomationRun[]; cancelledAt?: number; queued?: boolean;
};

export type AgentAutomationCommand =
  | { action: "save"; id?: string; revision?: number; task: AgentAutomationInput }
  | { action: "run"; id: string; revision: number; retryRunId?: string }
  | { action: "pause" | "resume" | "cancel" | "delete"; id: string; revision: number };

export type AgentGoalRef = { id: string; revision: number };
export type AgentGoal = AgentGoalRef & {
  objective: string; status: "active" | "paused" | "completed" | "blocked";
  rounds: number; maxRounds: number; reason?: string; running: boolean;
};
export type AgentGoalCommand =
  | { action: "create"; objective: string }
  | (AgentGoalRef & { action: "edit"; objective: string })
  | (AgentGoalRef & { action: "pause" | "resume" | "clear" });

export type AgentToolCall = ToolCall & { question?: QuestionRequest & { callId: string } };

export type AgentMention = {
  id: string;
  label: string;
  source:
    | { kind: "canvas"; canvasId: string; canvasName: string; nodeId: string; nodeName: string; outputId: string; outputName: string }
    | { kind: "asset"; path: string; libraryDirectory?: string };
  dataType: string;
  value: unknown;
};

export type AgentStats = {
  tokens: { input: number; output: number; cacheRead: number; cacheWrite: number; total: number };
  tokensPerSecond?: number;
};

export type AgentContext = { tokens: number | null; contextWindow: number; percent: number | null };

export type AgentSubAgent = {
  file: string;
  parentFile: string;
  name: string;
  task: string;
  status: "running" | "completed" | "error" | "limited" | "cancelled" | "inputRequired";
  result?: string;
  providerId?: string;
  modelId?: string;
  thinkingLevel?: AgentThinkingLevel;
};

export type AgentEvent =
  | { type: "text" | "thinking"; blockId: string; delta?: string; content?: string; done?: boolean }
  | { type: "compaction"; active: boolean }
  | { type: "thinkingLevelFallback"; requested: "xhigh"; effective: "off" | "minimal" | "low" | "medium" | "high"; message: string }
  | { type: "plan"; active: boolean; approved?: boolean }
  | { type: "goal"; goal: AgentGoal | null }
  | { type: "tool"; blockId: string; tool: AgentToolCall }
  | ({ type: "canvasCall"; callId: string } & CanvasToolCall)
  | ({ type: "question"; callId: string; toolCallId: string } & QuestionRequest)
  | { type: "error"; message: string }
  | { type: "session"; file: string }
  | { type: "userMessage"; id: string; content?: string; attachments?: { name: string; path: string; mimeType: string }[]; mentions?: AgentMention[] }
  | { type: "subAgent"; agent: AgentSubAgent }
  | { type: "subAgentEvent"; file: string; event: AgentEvent }
  | { type: "report"; parentFile: string; file: string; name: string; content: string; id: string }
  | { type: "queue"; queue: AgentQueue }
  | { type: "accepted"; runId?: string; message?: AgentQueuedMessage & { mode: AgentDeliveryMode } }
  | { type: "stats"; stats: AgentStats; contextUsage?: AgentContext }
  | { type: "done" };
