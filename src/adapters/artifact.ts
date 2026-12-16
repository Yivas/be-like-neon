import type {
  AdapterContract,
  AdapterOperationResult,
  AdapterOptions,
  AdapterStatus,
  DetectOptions,
  ModeOptions,
  PriorityTier,
  PriorityVerification,
  Scope,
} from "../core/adapter.ts";
import { blockFingerprint, ComposeError, renderManagedBlock } from "../core/compose.ts";
import { assertModeAllowed, loadPreset, type Mode, type PresetDocument } from "../core/presets.ts";
import { createStateStore, type InstallRecord } from "../core/state.ts";
import type { AdapterDeps } from "./deps.ts";
import {
  deleteFileIfExists,
  findOwnedRecord,
  readTextIfExists,
  writeTextFile,
} from "./shared.ts";

export const ARTIFACT_HEADER = "// Managed by be-like-neon (generated). Do not edit by hand.";

export interface ArtifactParseResult {
  managed: boolean;
  mode: Mode | null;
  presetVersion: string | null;
  scope: Scope | null;
  blockSha256: string | null;
}

export interface OwnedArtifactConfig {
  id: string;
  displayName: string;
  priorityTier: PriorityTier;
  priorityVerification: PriorityVerification;
  detect: (options: DetectOptions) => boolean;
  resolveArtifactPath: (options: AdapterOptions) => string;
  render: (preset: PresetDocument, scope: Scope) => string;
}

export function parseManagedArtifact(content: string): ArtifactParseResult {
  if (!content.startsWith(ARTIFACT_HEADER)) {
    return { managed: false, mode: null, presetVersion: null, scope: null, blockSha256: null };
  }
  const headerMatch = /^\/\/ Mode: (safe|experimental)\. Preset: (\S+)\. Scope: (global|project)\.$/m.exec(
    content,
  );
  const modeValue = headerMatch?.[1];
  const mode: Mode | null =
    modeValue === "safe" || modeValue === "experimental" ? modeValue : null;
  const presetVersion = headerMatch?.[2] ?? null;
  const scopeValue = headerMatch?.[3];
  const scope: Scope | null =
    scopeValue === "global" || scopeValue === "project" ? scopeValue : null;
  const blockMatch = /^const BLOCK = (".*");$/m.exec(content);
  let blockSha256: string | null = null;
  if (blockMatch?.[1]) {
    try {
      const embedded: unknown = JSON.parse(blockMatch[1]);
      if (typeof embedded === "string") {
        blockSha256 = blockFingerprint(embedded);
      }
    } catch {
      blockSha256 = null;
    }
  }
  return { managed: true, mode, presetVersion, scope, blockSha256 };
}

const EMPTY_STATUS: Omit<
  AdapterStatus,
  "id" | "displayName" | "priorityTier" | "priorityVerification"
> = {
  installed: false,
  mode: null,
  presetVersion: null,
  modified: false,
  target: null,
  blockSha256: null,
  effective: false,
};

function isCanonicalArtifact(content: string, parsed: ArtifactParseResult, render: OwnedArtifactConfig["render"]): boolean {
  if (parsed.mode === null || parsed.scope === null) return false;
  try {
    return content === render(loadPreset(parsed.mode), parsed.scope);
  } catch {
    return false;
  }
}

export function createOwnedArtifactAdapter(
  config: OwnedArtifactConfig,
  deps: AdapterDeps,
): AdapterContract {
  const store = createStateStore(deps.stateFile);

  const baseStatus = (): Pick<
    AdapterStatus,
    "id" | "displayName" | "priorityTier" | "priorityVerification"
  > => ({
    id: config.id,
    displayName: config.displayName,
    priorityTier: config.priorityTier,
    priorityVerification: config.priorityVerification,
  });

  const install = (options: ModeOptions): AdapterOperationResult => {
    assertModeAllowed(options.mode, {
      acceptExperimentalRisk: options.acceptExperimentalRisk,
    });
    const preset = loadPreset(options.mode);
    const owned = findOwnedRecord(store, config.id, options.scope);
    const freshPath = config.resolveArtifactPath(options);
    const target = owned?.target ?? freshPath;
    const existingRecord = store.get(target);
    const previousState = owned ?? existingRecord;
    const existing = readTextIfExists(target);
    if (existing !== undefined) {
      const parsed = parseManagedArtifact(existing);
      if (!parsed.managed) {
        throw new ComposeError(
          `Refusing to overwrite unmanaged file at ${target}. Remove it manually if it is obsolete.`,
        );
      }
      if (previousState) {
        if (blockFingerprint(existing) !== previousState.fileSha256 && !options.force) {
          throw new ComposeError(
            "Managed artifact was edited manually. Re-run with force to overwrite it.",
          );
        }
      } else if (!options.force && !isCanonicalArtifact(existing, parsed, config.render)) {
        throw new ComposeError(
          `Found an edited be-like-neon managed file at ${target}. Re-run with --force to overwrite it.`,
        );
      }
    }

    const scopeForRender = previousState?.scope ?? options.scope;
    const content = config.render(preset, scopeForRender);
    const changed = content !== existing;
    const blockText = renderManagedBlock(preset, "\n");
    const owners = existingRecord
      ? Array.from(new Set([...existingRecord.owners, config.id]))
      : [config.id];
    const messages: string[] = [];
    if (owned && target !== freshPath) {
      messages.push(
        `recorded target is no longer the current harness target (${freshPath}), uninstall first to migrate`,
      );
    }
    if (!options.dryRun) {
      if (changed || existing === undefined) writeTextFile(target, content);
      const record: InstallRecord = {
        target,
        mode: preset.mode,
        presetVersion: preset.version,
        presetHash: preset.sha256,
        scope: existingRecord?.scope ?? options.scope,
        owners,
        eol: "\n",
        fileExisted: existingRecord?.fileExisted ?? false,
        originalSha256: existingRecord?.originalSha256 ?? null,
        addedPrefix: "",
        addedSuffix: "",
        blockSha256: blockFingerprint(blockText),
        fileSha256: blockFingerprint(content),
      };
      store.set(record);
    }
    return {
      adapterId: config.id,
      changed,
      dryRun: options.dryRun,
      target,
      message: messages.length > 0 ? messages.join(". ") : null,
    };
  };

  const switchMode = (options: ModeOptions): AdapterOperationResult => {
    assertModeAllowed(options.mode, {
      acceptExperimentalRisk: options.acceptExperimentalRisk,
    });
    const preset = loadPreset(options.mode);
    const owned = findOwnedRecord(store, config.id, options.scope);
    const target = owned?.target ?? config.resolveArtifactPath(options);
    const existingRecord = store.get(target) ?? owned;
    if (!owned && existingRecord && !existingRecord.owners.includes(config.id)) {
      throw new Error(
        `Managed artifact at ${target} is owned by ${existingRecord.owners.join(", ")}. Install this adapter first to share it.`,
      );
    }
    const existing = readTextIfExists(target);
    if (existing === undefined) {
      throw new Error(`be-like-neon is not installed for ${config.displayName} (${options.scope}).`);
    }
    const parsed = parseManagedArtifact(existing);
    if (!parsed.managed) {
      throw new Error(`be-like-neon is not installed for ${config.displayName} (${options.scope}).`);
    }
    if (existingRecord) {
      if (blockFingerprint(existing) !== existingRecord.fileSha256 && !options.force) {
        throw new ComposeError(
          "Managed artifact was edited manually. Re-run with force to overwrite it.",
        );
      }
    } else if (!options.force && !isCanonicalArtifact(existing, parsed, config.render)) {
      throw new ComposeError(
        `Found an edited be-like-neon managed file at ${target}. Re-run with --force to overwrite it.`,
      );
    }

    const content = config.render(preset, existingRecord?.scope ?? options.scope);
    const changed = content !== existing;
    const owners = existingRecord ? existingRecord.owners : [config.id];
    if (!options.dryRun) {
      if (changed) writeTextFile(target, content);
      store.set({
        target,
        mode: preset.mode,
        presetVersion: preset.version,
        presetHash: preset.sha256,
        scope: existingRecord?.scope ?? options.scope,
        owners,
        eol: "\n",
        fileExisted: existingRecord?.fileExisted ?? false,
        originalSha256: existingRecord?.originalSha256 ?? null,
        addedPrefix: "",
        addedSuffix: "",
        blockSha256: blockFingerprint(renderManagedBlock(preset, "\n")),
        fileSha256: blockFingerprint(content),
      });
    }
    return {
      adapterId: config.id,
      changed,
      dryRun: options.dryRun,
      target,
      message:
        existingRecord && existingRecord.owners.length > 1
          ? `applies to shared target owners ${existingRecord.owners.join(", ")}`
          : null,
    };
  };

  const status = (options: AdapterOptions): AdapterStatus => {
    const owned = findOwnedRecord(store, config.id, options.scope);
    const freshPath = config.resolveArtifactPath(options);
    const target = owned?.target ?? freshPath;
    const record = store.get(target) ?? owned;
    const existing = readTextIfExists(target);
    if (existing === undefined) {
      return { ...baseStatus(), ...EMPTY_STATUS };
    }
    const parsed = parseManagedArtifact(existing);
    if (!parsed.managed) {
      return { ...baseStatus(), ...EMPTY_STATUS };
    }
    const presetVersion =
      parsed.presetVersion ?? (parsed.mode ? loadPreset(parsed.mode).version : null);
    const modified = record
      ? blockFingerprint(existing) !== record.fileSha256
      : !isCanonicalArtifact(existing, parsed, config.render);
    return {
      ...baseStatus(),
      installed: true,
      mode: parsed.mode,
      presetVersion,
      modified,
      target,
      blockSha256: parsed.blockSha256,
      effective: target === freshPath,
    };
  };

  const uninstall = (options: AdapterOptions): AdapterOperationResult => {
    const owned = findOwnedRecord(store, config.id, options.scope);
    if (owned) {
      if (owned.owners.length > 1) {
        const remaining = owned.owners.filter((owner) => owner !== config.id);
        if (!options.dryRun) store.set({ ...owned, owners: remaining });
        return {
          adapterId: config.id,
          changed: true,
          dryRun: options.dryRun,
          target: owned.target,
          message: `kept managed artifact for remaining owners: ${remaining.join(", ")}`,
        };
      }
      const target = owned.target;
      const existing = readTextIfExists(target);
      if (existing === undefined) {
        if (!options.dryRun) store.delete(target);
        return {
          adapterId: config.id,
          changed: false,
          dryRun: options.dryRun,
          target,
          message: "target file not found, cleared state",
        };
      }
      const parsed = parseManagedArtifact(existing);
      if (!parsed.managed) {
        throw new ComposeError(
          `File at ${target} is not a be-like-neon managed artifact. Refusing to delete it.`,
        );
      }
      if (blockFingerprint(existing) !== owned.fileSha256 && !options.force) {
        throw new ComposeError(
          "Managed artifact was edited manually. Re-run with force to remove it.",
        );
      }
      if (!options.dryRun) {
        deleteFileIfExists(target);
        store.delete(target);
      }
      return {
        adapterId: config.id,
        changed: true,
        dryRun: options.dryRun,
        target,
        message: null,
      };
    }

    const target = config.resolveArtifactPath(options);
    const recordAtTarget = store.get(target);
    if (recordAtTarget && !recordAtTarget.owners.includes(config.id)) {
      throw new Error(
        `Managed artifact at ${target} is owned by ${recordAtTarget.owners.join(", ")}. Run uninstall for that adapter instead.`,
      );
    }
    const existing = readTextIfExists(target);
    if (existing === undefined) {
      return { adapterId: config.id, changed: false, dryRun: options.dryRun, target, message: null };
    }
    const parsed = parseManagedArtifact(existing);
    if (!parsed.managed) {
      return { adapterId: config.id, changed: false, dryRun: options.dryRun, target, message: null };
    }
    if (!options.force && !isCanonicalArtifact(existing, parsed, config.render)) {
      throw new ComposeError(
        `Found an edited be-like-neon managed file at ${target}. Re-run with --force to remove it.`,
      );
    }
    if (!options.dryRun) {
      deleteFileIfExists(target);
      if (recordAtTarget) store.delete(target);
    }
    return {
      adapterId: config.id,
      changed: true,
      dryRun: options.dryRun,
      target,
      message: "removed untracked managed artifact, original file state unknown",
    };
  };

  return {
    id: config.id,
    displayName: config.displayName,
    priorityTier: config.priorityTier,
    priorityVerification: config.priorityVerification,
    detect: (options) => config.detect(options),
    install,
    switchMode,
    status,
    uninstall,
  };
}
