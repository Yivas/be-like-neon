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
import { loadPreset } from "../core/presets.ts";
import type { AdapterDeps } from "./deps.ts";
import {
  canonicalBlockSha256,
  createTargetAccess,
  deleteFileIfExists,
  ownerNames,
  readTextIfExists,
  type TargetAccess,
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
  const { store, resolve, mutations } = createTargetAccess(config.id, deps, config.resolveInstallTarget);

  const apply = (
    options: ModeOptions,
    { owned, record, owners, legacy, target, freshTarget }: TargetAccess,
    switching: boolean,
  ): AdapterOperationResult => {
    const preset = loadPreset(options.mode);
    if (switching && !owned && record && !legacy) {
      throw new Error(
        `Managed block at ${target} is owned by ${ownerNames(record.owners)}. Install this adapter first to share it.`,
      );
    }
    const existing = readTextIfExists(target);
    const block = existing === undefined ? undefined : findManagedBlock(existing);
    if (switching && !block) {
      throw new Error(`be-like-neon is not installed for ${config.displayName} (${options.scope}).`);
    }
    if (existing !== undefined && block && !record && !options.force && !isCanonicalBlock(existing, block)) {
      throw new ComposeError(
        `Found an untracked managed block at ${target}. Re-run with --force to replace it.`,
      );
    }

    const outcome = applyPreset(
      existing,
      preset,
      record ? { previousState: record, force: options.force } : { force: options.force },
    );
    const messages: string[] = [];
    if (!owned && record && !legacy) {
      messages.push(`shares target with ${ownerNames(record.owners)}`);
    } else if (switching && owners.length > 1) {
      messages.push(`applies to shared target owners ${ownerNames(owners)}`);
    }
    if (owned && target !== freshTarget) {
      messages.push(
        `recorded target is no longer the current harness target (${freshTarget}), uninstall first to migrate`,
      );
    }
    const note = config.targetNote?.(target, options);
    if (note) messages.push(note);

    if (!options.dryRun) {
      store.set({
        target,
        mode: preset.mode,
        presetVersion: preset.version,
        presetHash: preset.sha256,
        owners,
        ...outcome.restore,
        fileSha256: blockFingerprint(outcome.document),
      }, () => {
        if (outcome.changed) writeTextFile(target, outcome.document);
      });
    }

    return {
      adapterId: config.id,
      changed: outcome.changed || !owned,
      dryRun: options.dryRun,
      target,
      message: messages.length ? messages.join(". ") : null,
    };
  };

  const status = (options: AdapterOptions): AdapterStatus => {
    const { owned, target, freshTarget } = resolve(options);
    if (!owned) return { ...baseStatus(config), ...EMPTY_STATUS };
    const existing = readTextIfExists(target);
    if (existing === undefined) return { ...baseStatus(config), ...EMPTY_STATUS };
    const block = findManagedBlock(existing);
    if (!block) return { ...baseStatus(config), ...EMPTY_STATUS };
    const currentBlockSha = blockFingerprint(existing.slice(block.start, block.end));
    return {
      ...baseStatus(config),
      installed: true,
      mode: block.mode ?? null,
      presetVersion: owned.presetVersion,
      modified: currentBlockSha !== owned.blockSha256 || blockFingerprint(existing) !== owned.fileSha256,
      target,
      blockSha256: currentBlockSha,
      effective: target === freshTarget,
    };
  };

  const uninstall = (
    options: AdapterOptions,
    { owned, record, legacy, remaining, target }: TargetAccess,
  ): AdapterOperationResult => {
    const result = { adapterId: config.id, dryRun: options.dryRun, target };
    if (!owned && record && !legacy) {
      throw new Error(
        `Managed block at ${target} is owned by ${ownerNames(record.owners)}. Run uninstall for that adapter instead.`,
      );
    }
    if (record && remaining.length) {
      if (!options.dryRun) store.set({ ...record, owners: remaining });
      return {
        ...result,
        changed: true,
        message: `kept managed block for remaining owners: ${ownerNames(remaining)}`,
      };
    }
    const existing = readTextIfExists(target);
    const block = existing === undefined ? undefined : findManagedBlock(existing);
    if (existing === undefined || !block) {
      if (record && !options.dryRun) store.delete(target);
      const missing = existing === undefined ? "target file" : "managed block";
      return { ...result, changed: false, message: record ? `${missing} not found, cleared state` : null };
    }
    if (!record && !options.force && !isCanonicalBlock(existing, block)) {
      throw new ComposeError(
        `Found an untracked managed block at ${target}. Re-run with --force to remove it.`,
      );
    }
    const outcome = removeManagedBlock(existing, record, { force: options.force });
    if (!options.dryRun) {
      if (record && !record.fileExisted && outcome.document.length === 0) {
        deleteFileIfExists(target);
      } else {
        writeTextFile(target, outcome.document);
      }
      if (record) store.delete(target);
    }
    return {
      ...result,
      changed: true,
      message: !record ? "removed untracked managed block, original file state unknown"
        : outcome.exact ? null : "removed managed block preserving later user edits",
    };
  };

  return {
    id: config.id,
    displayName: config.displayName,
    priorityTier: config.priorityTier,
    priorityVerification: config.priorityVerification,
    detect: (options) => config.detect(options),
    ...mutations(apply, uninstall),
    status,
  };
}
