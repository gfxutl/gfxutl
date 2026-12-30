export type RendererPluginStatus = "loading" | "bundling" | "active" | "error";

export interface GitHubPluginSource {
  kind: "github";
  repository: string;
  ref: string;
  path: string;
}

export interface RendererPluginFile {
  path: string;
  source: string;
}

export interface RendererPluginPackage {
  id: string;
  name: string;
  version?: string;
  entry: string;
  files: RendererPluginFile[];
  source?: GitHubPluginSource;
}

export interface RendererPluginBundle {
  id: string;
  name: string;
  version?: string;
  entry: string;
  moduleCount: number;
  code: string;
  source?: GitHubPluginSource;
}

export interface RendererPluginInfo {
  id: string;
  name: string;
  version?: string;
  entry: string;
  status: RendererPluginStatus;
  moduleCount: number;
  bundleBytes?: number;
  error?: string;
  source?: GitHubPluginSource;
}

export interface RendererPluginFrame {
  time: number;
  fps: number;
  mode: "realtime" | "playback" | "export" | "still";
}
