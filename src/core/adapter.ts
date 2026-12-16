import type { Mode } from "./presets.ts";

export type Scope = "global" | "project";

export interface DetectOptions {
  scope: Scope;
  directory: string | undefined;
}

export interface AdapterOptions extends DetectOptions {
  dryRun: boolean;
  force: boolean;
}

export interface ModeOptions extends AdapterOptions {
  mode: Mode;
  acceptExperimentalRisk: boolean;
}

export interface AdapterOperationResult {
  adapterId: string;
  changed: boolean;
  dryRun: boolean;
  target: string | null;
  message: string | null;
}

export interface AdapterStatus {
  id: string;
  displayName: string;
  installed: boolean;
  mode: Mode | null;
  presetVersion: string | null;
  modified: boolean;
  target: string | null;
}

export interface AdapterContract {
  readonly id: string;
  readonly displayName: string;
  detect(options: DetectOptions): boolean | Promise<boolean>;
  install(options: ModeOptions): AdapterOperationResult | Promise<AdapterOperationResult>;
  switchMode(options: ModeOptions): AdapterOperationResult | Promise<AdapterOperationResult>;
  status(options: AdapterOptions): AdapterStatus | Promise<AdapterStatus>;
  uninstall(options: AdapterOptions): AdapterOperationResult | Promise<AdapterOperationResult>;
}
