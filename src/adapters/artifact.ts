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
import { blockFingerprint, ComposeError, findManagedBlock, renderManagedBlock } from "../core/compose.ts";
import { loadPreset, type Mode, type PresetDocument } from "../core/presets.ts";
import type { AdapterDeps } from "./deps.ts";
import {
  createTargetAccess,
  deleteFileIfExists,
  ownerNames,
  readTextIfExists,
  type TargetAccess,
  writeTextFile,
} from "./shared.ts";

export const ARTIFACT_HEADER = "// Managed by be-like-neon (generated). Do not edit by hand.";

// Standalone source shared by both generated hooks. Only consume paired, unfenced lines.
export const STRIP_EXISTING = [
  "function stripExisting(text) {",
  '  let result = "", fence = "", start = -1, kept = 0;',
  '  for (const match of text.matchAll(/[^\\n]*\\n|[^\\n]+$/g)) {',
  '    const line = match[0].replace(/\\r?\\n$/, "");',
  '    const marker = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);',
  '    if (fence) {',
  '      if (marker && marker[1].startsWith(fence) && /^[ \\t]*$/.test(marker[2])) fence = "";',
  '      continue;',
  '    }',
  '    if (marker && !(marker[1][0] === "`" && marker[2].includes("`"))) {',
  '      fence = marker[1];',
  '    } else if (/^<be_like_neon(\\s[^<>]*)?>$/.test(line)) {',
  '      start = match.index;',
  '    } else if (line === "</be_like_neon>" && start !== -1) {',
  '      result += text.slice(kept, start);',
  '      kept = match.index + match[0].length;',
  '      start = -1;',
  '    }',
  '  }',
  '  return result + text.slice(kept);',
  '}',
].join("\n");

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
  const unmanaged = { managed: false, mode: null, presetVersion: null, scope: null, blockSha256: null };
  const [header, metadata, declaration] = content.split(/\r?\n/, 3);
  if (header !== ARTIFACT_HEADER) return unmanaged;
  const fields = /^\/\/ Mode: (safe|experimental)\. Preset: (\d+\.\d+\.\d+)\. Scope: (global|project)\.$/.exec(metadata ?? "");
  const mode = fields?.[1];
  const presetVersion = fields?.[2];
  const scope = fields?.[3];
  const literal = /^const BLOCK = (".*");$/.exec(declaration ?? "")?.[1];
  if ((mode !== "safe" && mode !== "experimental") || !presetVersion ||
      (scope !== "global" && scope !== "project") || !literal) return unmanaged;
  try {
    const embedded: unknown = JSON.parse(literal);
    if (typeof embedded !== "string") return unmanaged;
    const block = findManagedBlock(embedded);
    if (!block || block.start !== 0 || block.end !== embedded.length || block.mode !== mode) return unmanaged;
    return { managed: true, mode, presetVersion, scope, blockSha256: blockFingerprint(embedded) };
  } catch {
    return unmanaged;
  }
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
  const { store, resolve, mutations } = createTargetAccess(config.id, deps, config.resolveArtifactPath);

  const baseStatus = (): Pick<
    AdapterStatus,
    "id" | "displayName" | "priorityTier" | "priorityVerification"
  > => ({
    id: config.id,
    displayName: config.displayName,
    priorityTier: config.priorityTier,
    priorityVerification: config.priorityVerification,
  });

  const apply = (
    options: ModeOptions,
    { owned, record, owners, target, freshTarget }: TargetAccess,
    switching: boolean,
  ): AdapterOperationResult => {
    const preset = loadPreset(options.mode);
    if (switching && !owned && record) {
      throw new Error(
        `Managed artifact at ${target} is owned by ${ownerNames(record.owners)}. Install this adapter first to share it.`,
      );
    }
    const existing = readTextIfExists(target);
    if (switching && existing === undefined) {
      throw new Error(`be-like-neon is not installed for ${config.displayName} (${options.scope}).`);
    }
    const parsed = existing === undefined ? undefined : parseManagedArtifact(existing);
    if (existing !== undefined && parsed) {
      if (!parsed.managed) {
        throw new ComposeError(
          `Refusing to overwrite unmanaged file at ${target}. Remove it manually if it is obsolete.`,
        );
      }
      if (record) {
        if (blockFingerprint(existing) !== record.fileSha256 && !options.force) {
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
    const content = config.render(preset, record && parsed?.scope ? parsed.scope : options.scope);
    const changed = content !== existing;
    const messages: string[] = [];
    if (owned && target !== freshTarget) {
      messages.push(
        `recorded target is no longer the current harness target (${freshTarget}), uninstall first to migrate`,
      );
    }
    if (switching && owners.length > 1) {
      messages.push(`applies to shared target owners ${ownerNames(owners)}`);
    }
    if (!options.dryRun) {
      store.set({
        target,
        mode: preset.mode,
        presetVersion: preset.version,
        presetHash: preset.sha256,
        owners,
        eol: "\n",
        fileExisted: record?.fileExisted ?? false,
        originalSha256: record?.originalSha256 ?? null,
        addedPrefix: "",
        addedSuffix: "",
        blockSha256: blockFingerprint(renderManagedBlock(preset, "\n")),
        fileSha256: blockFingerprint(content),
      }, () => {
        if (changed) writeTextFile(target, content);
      });
    }
    return {
      adapterId: config.id,
      changed: changed || !owned,
      dryRun: options.dryRun,
      target,
      message: messages.length > 0 ? messages.join(". ") : null,
    };
  };

  const status = (options: AdapterOptions): AdapterStatus => {
    const { owned, target, freshTarget } = resolve(options);
    if (!owned) return { ...baseStatus(), ...EMPTY_STATUS };
    const existing = readTextIfExists(target);
    if (existing === undefined) return { ...baseStatus(), ...EMPTY_STATUS };
    const parsed = parseManagedArtifact(existing);
    if (!parsed.managed) return { ...baseStatus(), ...EMPTY_STATUS };
    return {
      ...baseStatus(),
      installed: true,
      mode: parsed.mode,
      presetVersion: parsed.presetVersion,
      modified: blockFingerprint(existing) !== owned.fileSha256,
      target,
      blockSha256: parsed.blockSha256,
      effective: target === freshTarget,
    };
  };

  const uninstall = (
    options: AdapterOptions,
    { owned, record, remaining, target }: TargetAccess,
  ): AdapterOperationResult => {
    const result = { adapterId: config.id, dryRun: options.dryRun, target };
    if (!owned && record) {
      throw new Error(
        `Managed artifact at ${target} is owned by ${ownerNames(record.owners)}. Run uninstall for that adapter instead.`,
      );
    }
    if (owned && remaining.length) {
      if (!options.dryRun) store.set({ ...owned, owners: remaining });
      return {
        ...result,
        changed: true,
        message: `kept managed artifact for remaining owners: ${ownerNames(remaining)}`,
      };
    }
    const existing = readTextIfExists(target);
    if (existing === undefined) {
      if (owned && !options.dryRun) store.delete(target);
      return { ...result, changed: false, message: owned ? "target file not found, cleared state" : null };
    }
    const parsed = parseManagedArtifact(existing);
    if (!parsed.managed) {
      if (!owned) return { ...result, changed: false, message: null };
      throw new ComposeError(
        `File at ${target} is not a be-like-neon managed artifact. Refusing to delete it.`,
      );
    }
    if (owned) {
      if (blockFingerprint(existing) !== owned.fileSha256 && !options.force) {
        throw new ComposeError(
          "Managed artifact was edited manually. Re-run with force to remove it.",
        );
      }
    } else if (!options.force && !isCanonicalArtifact(existing, parsed, config.render)) {
      throw new ComposeError(
        `Found an edited be-like-neon managed file at ${target}. Re-run with --force to remove it.`,
      );
    }
    if (!options.dryRun) {
      deleteFileIfExists(target);
      if (owned) store.delete(target);
    }
    return {
      ...result,
      changed: true,
      message: owned ? null : "removed untracked managed artifact, original file state unknown",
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
