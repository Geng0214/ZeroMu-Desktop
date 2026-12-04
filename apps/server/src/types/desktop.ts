export type PluginInstallType = "node" | "tool" | "skill" | "provider" | "agent";
export type PluginInstallRequest = { type: PluginInstallType; url: string; fileName: string };

export type LocalModelSelectionKind = "image" | "video" | "textEncoder" | "vae";
export type LocalModelSelection = { id: string; name: string };
export type LocalModelAddInput = { type: "image" | "video"; modelId: string; textEncoderId?: string; vaeId?: string };

export type desktopUpdateAttempt = {
  attemptId: string;
  runtimeId: string;
  channel: string;
  targetVersion: string;
  targetHash: string;
  failure?: string;
};

export type updateSnapshot = {
  version: string;
  channel: string;
  hash: string;
  latestVersion: string;
  latestHash: string;
  error: string;
  updateAvailable: boolean;
  updateReady: boolean;
  updating: boolean;
  canUpdate: boolean;
  sourceConfigured?: boolean;
  installFailure?: {
    attemptId: string;
    targetVersion: string;
    targetHash: string;
    currentVersion: string;
    currentHash: string;
    message: string;
    downloadUrl: string;
  };
};

export interface DesktopRuntime {
  openUrl(url: string): void;
  setTitleBarDark?(dark: boolean): void;
  readClipboardText(): string | null;
  writeClipboardText(text: string): void;
  selectProviderFile(): Promise<string | null>;
  selectLocalModelFile(kind: LocalModelSelectionKind): Promise<LocalModelSelection | null>;
  addLocalModel(input: LocalModelAddInput): Promise<{
    model: { id: string; label: string; type: "image" | "video" };
    apiUrl: string;
    apiKey: string;
  }>;
  selectDirectory(): Promise<string | null>;
  selectSaveFile(fileName: string): Promise<string | null>;
  saveFile(token: string, content: Uint8Array): Promise<boolean>;
  ready(failed?: boolean): Promise<void>;
  openDevTools(): void;
  updater: {
    getLocalInfo(): Promise<{ version: string; channel: string; hash: string; baseUrl: string }>;
    updateInfo(): { version?: string; hash?: string; error?: string; installError?: string; updateAvailable?: boolean; updateReady?: boolean } | undefined;
    checkForUpdate(): Promise<{ error?: string }>;
    confirmStartup?(failed?: boolean): void | Promise<void>;
    downloadUpdate?(): Promise<void>;
    applyUpdate?(): Promise<void>;
  };
}
