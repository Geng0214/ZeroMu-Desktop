import { shallowRef } from "vue";
import type { AgentAttachment } from "./types";

export type HomeAgentDraft = {
  id: string;
  directory: string;
  text: string;
  attachments: AgentAttachment[];
  model: string;
  reasoningEffort?: string;
};

export const homeAgentDraft = shallowRef<HomeAgentDraft>();
