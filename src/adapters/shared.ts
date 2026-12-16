import * as fs from "node:fs";
import * as path from "node:path";
import type { AdapterOperationResult, AdapterOptions, DetectOptions, ModeOptions } from "../core/adapter.ts";
import { blockFingerprint, renderManagedBlock } from "../core/compose.ts";
import { assertModeAllowed, loadPreset, type Mode } from "../core/presets.ts";
import { createStateStore, LEGACY_OWNER, type InstallOwner, type InstallRecord } from "../core/state.ts";
import type { AdapterDeps } from "./deps.ts";

const GLOBAL_ROOT_ENV: Record<string, string> = {
  "mistral-vibe": "VIBE_HOME",
  "claude-code": "CLAUDE_CONFIG_DIR",
  codex: "CODEX_HOME",
  pi: "PI_CODING_AGENT_DIR",
  opencode: "XDG_CONFIG_HOME",
};

export function scopeRoot(adapterId: string, options: DetectOptions, deps: AdapterDeps): string {
  if (options.directory) return path.resolve(options.directory);
  if (options.scope === "project") return process.cwd();
  const key = GLOBAL_ROOT_ENV[adapterId];
  const override = key && deps.env[key];
  return path.resolve(override?.trim() ? override : deps.home);
}

// Resolve the closest existing component, including dangling links (which must fail closed).
function realPathForCreation(target: string): string {
  let current = target;
  while (!fs.lstatSync(current, { throwIfNoEntry: false })) {
    const parent = path.dirname(current);
    if (parent === current) throw new Error(`Cannot resolve path ${target}.`);
    current = parent;
  }
  return path.resolve(fs.realpathSync.native(current), path.relative(current, target));
}

function outside(root: string, target: string): boolean {
  const relative = path.relative(root, target);
  return relative === ".." || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative);
}

export function assertWithinRoot(root: string, target: string): void {
  const realRoot = realPathForCreation(root);
  if (outside(root, target) || outside(realRoot, realPathForCreation(path.dirname(target))) ||
      outside(realRoot, realPathForCreation(target))) {
    throw new Error(`Refusing target ${target} outside authorized root ${root}.`);
  }
}

function samePath(left: string, right: string): boolean {
  return left === right || realPathForCreation(left) === realPathForCreation(right);
}

function tryRealPathForCreation(target: string): string | undefined {
  try {
    return realPathForCreation(target);
  } catch {
    return undefined;
  }
}

function sameStoredPath(stored: string, activePath: string, activeRealPath: string): boolean {
  if (stored === activePath) return true;
  return tryRealPathForCreation(stored) === activeRealPath;
}

function sameOwner(left: InstallOwner, right: InstallOwner, rightRealRoot: string): boolean {
  return (
    left.adapterId === right.adapterId &&
    left.scope === right.scope &&
    sameStoredPath(left.root, right.root, rightRealRoot)
  );
}

function findOwnedRecord(
  records: InstallRecord[],
  owner: InstallOwner,
  realRoot: string,
): InstallRecord | undefined {
  return records.find((record) =>
    record.owners.some((entry) => sameOwner(entry, owner, realRoot)),
  );
}

export function ownerNames(owners: InstallOwner[]): string {
  return owners.map(owner => `${owner.adapterId} (${owner.scope})`).join(", ");
}

export function createTargetAccess(
  adapterId: string,
  deps: AdapterDeps,
  resolveTarget: (options: AdapterOptions) => string,
) {
  const store = createStateStore(deps.stateFile);

  function resolve(options: AdapterOptions) {
    const root = scopeRoot(adapterId, options, deps);
    const realRoot = realPathForCreation(root);
    const owner = { adapterId, scope: options.scope, root };
    const records = store.list();
    const owned = findOwnedRecord(records, owner, realRoot);
    const requested = path.resolve(resolveTarget(options));
    const candidate = owned?.target ?? requested;
    assertWithinRoot(root, candidate);
    const realCandidate = realPathForCreation(candidate);
    const matches = records.filter((entry) =>
      sameStoredPath(entry.target, candidate, realCandidate),
    );
    if (matches.length > 1) throw new Error(`Conflicting install records for ${candidate}.`);
    const record = matches[0];
    // Keep the original state key when another owner uses a different spelling.
    const target = record?.target ?? candidate;
    if (target !== candidate) assertWithinRoot(root, target);
    const freshTarget = samePath(requested, target) ? target : requested;
    const legacy = record?.owners.length === 1 && record.owners[0]?.adapterId === LEGACY_OWNER;
    const previousOwners = legacy ? [] : record?.owners ?? [];
    const owners = owned ? previousOwners : [...previousOwners, owner];
    const remaining = previousOwners.filter((entry) => !sameOwner(entry, owner, realRoot));
    return { owned, record, legacy, owners, remaining, freshTarget, target };
  }

  function mutate(options: AdapterOptions, action: (access: TargetAccess) => AdapterOperationResult) {
    const run = () => {
      const access = resolve(options);
      const stat = fs.statSync(access.target, { throwIfNoEntry: false });
      if (stat && stat.nlink > 1) throw new Error(`Refusing hard-linked target ${access.target}.`);
      return action(access);
    };
    return options.dryRun ? run() : store.withLock(run);
  }

  function mutations(
    apply: (options: ModeOptions, access: TargetAccess, switching: boolean) => AdapterOperationResult,
    remove: (options: AdapterOptions, access: TargetAccess) => AdapterOperationResult,
  ) {
    function changeMode(options: ModeOptions, switching: boolean) {
      assertModeAllowed(options.mode, { acceptExperimentalRisk: options.acceptExperimentalRisk });
      return mutate(options, access => apply(options, access, switching));
    }
    return {
      install: (options: ModeOptions) => changeMode(options, false),
      switchMode: (options: ModeOptions) => changeMode(options, true),
      uninstall: (options: AdapterOptions) => mutate(options, access => remove(options, access)),
    };
  }

  return { store, resolve, mutations };
}

export interface TargetAccess {
  owned: InstallRecord | undefined;
  record: InstallRecord | undefined;
  legacy: boolean;
  owners: InstallOwner[];
  remaining: InstallOwner[];
  target: string;
  freshTarget: string;
}

export function canonicalBlockSha256(mode: Mode): string {
  return blockFingerprint(renderManagedBlock(loadPreset(mode), "\n"));
}

export function readTextIfExists(filePath: string): string | undefined {
  if (!fs.existsSync(filePath)) return undefined;
  return fs.readFileSync(filePath, "utf-8");
}

export function writeTextFile(filePath: string, content: string): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, content, "utf-8");
}

export function deleteFileIfExists(filePath: string): void {
  try {
    fs.unlinkSync(filePath);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
}

export function pathExists(filePath: string): boolean {
  return fs.existsSync(filePath);
}
