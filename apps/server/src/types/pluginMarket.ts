export type MarketPlugin = {
  id: number;
  type: "node" | "tool" | "skill" | "agent" | "ext";
  identifier: string;
  name: string;
  author?: string | null;
  description?: string | null;
  cover?: string;
  url?: string;
  fileName?: string | null;
  version?: string | null;
};

export type PluginMarketPage = { list: MarketPlugin[]; total: number };
