import type {
  AdapterContract,
  AdapterOperationResult,
  AdapterOptions,
  AdapterStatus,
  DetectOptions,
  ModeOptions,
  PriorityTier,
  PriorityVerification,
} from "../core/adapter.ts";
import {
  applyPreset,
  blockFingerprint,
  ComposeError,
  findManagedBlock,
  removeManagedBlock,
} from "../core/compose.ts";
import { assertModeAllowed, loadPreset } from "../core/presets.ts";
import { createStateStore, type InstallRecord } from "../core/state.ts";
import type { AdapterDeps } from "./deps.ts";
import {
  canonicalBlockSha256,
  deleteFileIfExists,
  findOwnedRecord,
  readTextIfExists,
  writeTextFile,
} from "./shared.ts";

export interface ManagedFileAdapterConfig {
  id: string;
  displayName: string;
  priorityTier: PriorityTier;
  priorityVerification: PriorityVerification;
  detect: (options: DetectOptions) => boolean;
  resolveInstallTarget: (options: AdapterOptions) => string;
  targetNote?: (target: string, options: AdapterOptions) => string | null;
}

function joinMessages(messages: readonly string[]): string | null {
  return messages.length === 0 ? null : messages.join(". ");
}

function isCanonicalBlock(document: string, block: NonNullable<ReturnType<typeof findManagedBlock>>): boolean {
  if (block.mode === undefined) return false;
  return (
    blockFingerprint(document.slice(block.start, block.end)) ===
    canonicalBlockSha256(block.mode)
  );
}

function baseStatus(
  config: ManagedFileAdapterConfig,
): Pick<AdapterStatus, "id" | "displayName" | "priorityTier" | "priorityVerification"> {
  return {
    id: config.id,
    displayName: config.displayName,
    priorityTier: config.priorityTier,
    priorityVerification: config.priorityVerification,
  };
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

export function createManagedFileAdapter(
  config: ManagedFileAdapterConfig,
  deps: AdapterDeps,
): AdapterContract {
  const store = createStateStore(deps.stateFile);

  const install = (options: ModeOptions): AdapterOperationResult => {
    assertModeAllowed(options.mode, {
      acceptExperimentalRisk: options.acceptExperimentalRisk,
    });
    const preset = loadPreset(options.mode);
    const owned = findOwnedRecord(store, config.id, options.scope);
    const freshTarget = config.resolveInstallTarget(options);
    const target = owned ? owned.target : freshTarget;
    const existingRecord = store.get(target);
    const previousState = owned ?? existingRecord;
    const existing = readTextIfExists(target);

    if (existing !== undefined) {
      const block = findManagedBlock(existing);
      if (block && !existingRecord && !options.force && !isCanonicalBlock(existing, block)) {
        throw new ComposeError(
          `Found an untracked managed block at ${target}. Re-run with --force to replace it.`,
        );
      }
    }

    const outcome = applyPreset(
      existing,
      preset,
      previousState
        ? { previousState, force: options.force }
        : { force: options.force },
    );
    const owners = existingRecord
      ? Array.from(new Set([...existingRecord.owners, config.id]))
      : [config.id];
    const messages: string[] = [];
    if (!owned && existingRecord && !existingRecord.owners.includes(config.id)) {
      messages.push(`shares target with ${existingRecord.owners.join(", ")}`);
    }
    if (owned && target !== freshTarget) {
      messages.push(
        `recorded target is no longer the current harness target (${freshTarget}), uninstall first to migrate`,
      );
    }
    const note = config.targetNote?.(target, options);
    if (note) messages.push(note);

    if (!options.dryRun) {
      if (outcome.changed || existing === undefined) {
        writeTextFile(target, outcome.document);
      }
      const record: InstallRecord = {
        target,
        mode: preset.mode,
        presetVersion: preset.version,
        presetHash: preset.sha256,
        scope: existingRecord?.scope ?? options.scope,
        owners,
        ...outcome.restore,
        fileSha256: blockFingerprint(outcome.document),
      };
      store.set(record);
    }

    return {
      adapterId: config.id,
      changed: outcome.changed,
      dryRun: options.dryRun,
      target,
      message: joinMessages(messages),
    };
  };

  const switchMode = (options: ModeOptions): AdapterOperationResult => {
    assertModeAllowed(options.mode, {
      acceptExperimentalRisk: options.acceptExperimentalRisk,
    });
    const preset = loadPreset(options.mode);
    const owned = findOwnedRecord(store, config.id, options.scope);
    const target = owned?.target ?? config.resolveInstallTarget(options);
    const existingRecord = store.get(target) ?? owned;
    if (!owned && existingRecord && !existingRecord.owners.includes(config.id)) {
      throw new Error(
        `Managed block at ${target} is owned by ${existingRecord.owners.join(", ")}. Install this adapter first to share it.`,
      );
    }
    const existing = readTextIfExists(target);
    if (existing === undefined) {
      throw new Error(`be-like-neon is not installed for ${config.displayName} (${options.scope}).`);
    }
    const block = findManagedBlock(existing);
    if (!block) {
      throw new Error(`be-like-neon is not installed for ${config.displayName} (${options.scope}).`);
    }
    if (!existingRecord && !options.force && !isCanonicalBlock(existing, block)) {
      throw new ComposeError(
        `Found an untracked managed block at ${target}. Re-run with --force to replace it.`,
      );
    }

    const outcome = applyPreset(
      existing,
      preset,
      existingRecord ? { previousState: existingRecord, force: options.force } : { force: options.force },
    );
    const owners = existingRecord ? existingRecord.owners : [config.id];
    if (!options.dryRun) {
      if (outcome.changed) writeTextFile(target, outcome.document);
      store.set({
        target,
        mode: preset.mode,
        presetVersion: preset.version,
        presetHash: preset.sha256,
        scope: existingRecord?.scope ?? options.scope,
        owners,
        ...outcome.restore,
        fileSha256: blockFingerprint(outcome.document),
      });
    }
    const messages: string[] = [];
    if (existingRecord && existingRecord.owners.length > 1) {
      messages.push(`applies to shared target owners ${existingRecord.owners.join(", ")}`);
    }
    const note = config.targetNote?.(target, options);
    if (note) messages.push(note);

    return {
      adapterId: config.id,
      changed: outcome.changed,
      dryRun: options.dryRun,
      target,
      message: joinMessages(messages),
    };
  };

  const status = (options: AdapterOptions): AdapterStatus => {
    const owned = findOwnedRecord(store, config.id, options.scope);
    const freshTarget = config.resolveInstallTarget(options);
    const target = owned?.target ?? freshTarget;
    const record = store.get(target) ?? owned;
    const existing = readTextIfExists(target);
    if (existing === undefined) {
      return { ...baseStatus(config), ...EMPTY_STATUS };
    }
    const block = findManagedBlock(existing);
    if (!block) {
      return { ...baseStatus(config), ...EMPTY_STATUS };
    }
    const currentBlockSha = blockFingerprint(existing.slice(block.start, block.end));
    const detectedMode = block.mode ?? null;
    const presetVersion =
      record?.presetVersion ?? (detectedMode ? loadPreset(detectedMode).version : null);
    const modified = record
      ? currentBlockSha !== record.blockSha256 ||
        blockFingerprint(existing) !== record.fileSha256
      : block.mode === undefined || currentBlockSha !== canonicalBlockSha256(block.mode);
    return {
      ...baseStatus(config),
      installed: true,
      mode: detectedMode,
      presetVersion,
      modified,
      target,
      blockSha256: currentBlockSha,
      effective: target === freshTarget,
    };
  };

  const uninstall = (options: AdapterOptions): AdapterOperationResult => {
    const owned = findOwnedRecord(store, config.id, options.scope);
    if (owned) {
      if (owned.owners.length > 1) {
        const remaining = owned.owners.filter((owner) => owner !== config.id);
        if (!options.dryRun) {
          store.set({ ...owned, owners: remaining });
        }
        return {
          adapterId: config.id,
          changed: true,
          dryRun: options.dryRun,
          target: owned.target,
          message: `kept managed block for remaining owners: ${remaining.join(", ")}`,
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
      const block = findManagedBlock(existing);
      if (!block) {
        if (!options.dryRun) store.delete(target);
        return {
          adapterId: config.id,
          changed: false,
          dryRun: options.dryRun,
          target,
          message: "managed block not found, cleared state",
        };
      }
      const outcome = removeManagedBlock(existing, owned, { force: options.force });
      if (!options.dryRun) {
        if (!owned.fileExisted && outcome.document.length === 0) {
          deleteFileIfExists(target);
        } else {
          writeTextFile(target, outcome.document);
        }
        store.delete(target);
      }
      return {
        adapterId: config.id,
        changed: true,
        dryRun: options.dryRun,
        target,
        message: outcome.exact ? null : "removed managed block preserving later user edits",
      };
    }

    const target = config.resolveInstallTarget(options);
    const recordAtTarget = store.get(target);
    if (recordAtTarget && !recordAtTarget.owners.includes(config.id)) {
      throw new Error(
        `Managed block at ${target} is owned by ${recordAtTarget.owners.join(", ")}. Run uninstall for that adapter instead.`,
      );
    }
    const existing = readTextIfExists(target);
    if (existing === undefined) {
      return { adapterId: config.id, changed: false, dryRun: options.dryRun, target, message: null };
    }
    const block = findManagedBlock(existing);
    if (!block) {
      return { adapterId: config.id, changed: false, dryRun: options.dryRun, target, message: null };
    }
    if (!options.force && !isCanonicalBlock(existing, block)) {
      throw new ComposeError(
        `Found an untracked managed block at ${target}. Re-run with --force to remove it.`,
      );
    }
    const outcome = removeManagedBlock(existing, recordAtTarget, { force: options.force });
    if (!options.dryRun) {
      writeTextFile(target, outcome.document);
      if (recordAtTarget) store.delete(target);
    }
    return {
      adapterId: config.id,
      changed: true,
      dryRun: options.dryRun,
      target,
      message: "removed untracked managed block, original file state unknown",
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
