import { randomUUID } from "node:crypto";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { isValidSeparator, type RestoreInfo } from "./compose.ts";
import type { Scope } from "./adapter.ts";
import { isMode, type Mode } from "./presets.ts";

export interface InstallOwner {
  adapterId: string;
  scope: Scope;
  root: string;
}

export interface InstallRecord extends RestoreInfo {
  target: string;
  mode: Mode;
  presetVersion: string;
  presetHash: string;
  owners: InstallOwner[];
  fileSha256: string;
}

export interface StateStore {
  readonly filePath: string;
  get(target: string): InstallRecord | undefined;
  list(): InstallRecord[];
  withLock<T>(operation: () => T): T;
  set(record: InstallRecord, beforeWrite?: () => void): void;
  delete(target: string): void;
}

export class StateError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "StateError";
  }
}

interface StateFile {
  version: number;
  records: Record<string, InstallRecord>;
}

const STATE_FILE_VERSION = 2;

function isEol(value: unknown): value is "\n" | "\r\n" {
  return value === "\n" || value === "\r\n";
}

function isScope(value: unknown): value is Scope {
  return value === "global" || value === "project";
}

function isHash(value: unknown): boolean {
  return typeof value === "string" && /^[a-f0-9]{64}$/.test(value);
}

function validOwners(owners: unknown): boolean {
  if (!Array.isArray(owners) || owners.length === 0) return false;
  const keys = new Set<string>();
  for (const owner of owners) {
    if (!owner || typeof owner !== "object") return false;
    const { adapterId, scope, root } = owner as Partial<InstallOwner>;
    if (typeof adapterId !== "string" || !adapterId || adapterId.trim() !== adapterId ||
        !isScope(scope) || typeof root !== "string" || root.trim() !== root ||
        path.resolve(root) !== root) return false;
    const key = JSON.stringify([adapterId, scope, root]);
    if (keys.has(key)) return false;
    keys.add(key);
  }
  return true;
}

function isInstallRecord(value: unknown): value is InstallRecord {
  if (!value || typeof value !== "object") return false;
  const record = value as Record<string, unknown>;
  const owners = record.owners;
  return (
    typeof record.target === "string" &&
    isMode(record.mode) &&
    typeof record.presetVersion === "string" &&
    typeof record.presetHash === "string" &&
    validOwners(owners) &&
    isEol(record.eol) &&
    typeof record.fileExisted === "boolean" &&
    (record.originalSha256 === null || isHash(record.originalSha256)) &&
    isValidSeparator(record.addedPrefix, record.eol) &&
    isValidSeparator(record.addedSuffix, record.eol) &&
    isHash(record.blockSha256) &&
    isHash(record.fileSha256)
  );
}

// v1 predates adapters. Only an explicit operation at its exact target can claim it.
export const LEGACY_OWNER = "legacy-v1";

function legacyRoot(target: string, adapterId: string, scope: Scope): string {
  const directory = path.dirname(target);
  if (scope === "project") {
    if (adapterId === "pi" || adapterId === "opencode") return path.resolve(directory, "../..");
    if (adapterId === "claude-code" && path.basename(directory) === ".claude") return path.dirname(directory);
    return directory;
  }
  if (adapterId === "pi") {
    const agent = path.dirname(directory);
    return agent.endsWith(path.join(".pi", "agent")) ? path.resolve(agent, "../..") : agent;
  }
  if (adapterId === "opencode") {
    const config = path.resolve(directory, "../..");
    return path.basename(config) === ".config" ? path.dirname(config) : config;
  }
  return [".vibe", ".codex", ".claude", ".gemini"].includes(path.basename(directory))
    ? path.dirname(directory) : directory;
}

function upgradeRecord(value: unknown, version: number): unknown {
  if (!value || typeof value !== "object") return value;
  const { scope, addedLead, ...record } = value as Record<string, unknown>;
  const target = record.target;
  if (typeof target !== "string") return value;
  if (version === 1) {
    record.addedPrefix = addedLead;
    record.addedSuffix = "";
    // No whole-file digest was recorded in v1. Do not read arbitrary targets from state.
    if (record.fileSha256 === undefined) record.fileSha256 = record.blockSha256;
    if (record.owners === undefined) {
      record.owners = [{ adapterId: LEGACY_OWNER, scope: "project", root: path.dirname(target) }];
    }
  }
  // Early v2 records stored a single scope and adapter names only.
  if (isScope(scope) && Array.isArray(record.owners) && record.owners.every(id => typeof id === "string")) {
    record.owners = record.owners.map(adapterId => ({
      adapterId, scope, root: legacyRoot(target, adapterId, scope),
    }));
  }
  return record;
}

function parseStateFile(raw: string, filePath: string): StateFile {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    throw new StateError(`State file ${filePath} is not valid JSON: ${reason}`);
  }

  if (!parsed || typeof parsed !== "object") {
    throw new StateError(`State file ${filePath} must contain a JSON object.`);
  }

  const file = parsed as Record<string, unknown>;
  if (file.version !== 1 && file.version !== STATE_FILE_VERSION) {
    throw new StateError(
      `State file ${filePath} has unsupported version ${String(file.version)}.`,
    );
  }

  if (!file.records || typeof file.records !== "object" || Array.isArray(file.records)) {
    throw new StateError(`State file ${filePath} is missing a records object.`);
  }

  const records: Record<string, InstallRecord> = {};
  for (const [key, rawRecord] of Object.entries(file.records as Record<string, unknown>)) {
    const value = upgradeRecord(rawRecord, file.version);
    if (!isInstallRecord(value) || key !== value.target || path.resolve(key) !== key) {
      throw new StateError(`State file ${filePath} has an invalid record for ${key}.`);
    }
    records[key] = value;
  }

  return { version: STATE_FILE_VERSION, records };
}

const LOCK_TIMEOUT_MS = 10_000;
const STALE_LOCK_MS = 30_000;
const waitBuffer = new Int32Array(new SharedArrayBuffer(4));

function isTransient(error: unknown): boolean {
  const code = (error as NodeJS.ErrnoException).code;
  return code === "EPERM" || code === "EACCES" || code === "EBUSY";
}

function retryTransient(operation: () => void): void {
  for (let attempt = 0; ; attempt++) {
    try {
      operation();
      return;
    } catch (error) {
      if (!isTransient(error) || attempt >= 10) throw error;
      Atomics.wait(waitBuffer, 0, 0, 10 * (attempt + 1));
    }
  }
}

function clearStaleLock(lockPath: string): void {
  const stat = fs.statSync(lockPath, { throwIfNoEntry: false });
  if (!stat || Date.now() - stat.mtimeMs < STALE_LOCK_MS) return;

  // Serialize recovery so two waiters cannot unlink a newly acquired lock.
  const recovery = `${lockPath}.recovery`;
  const fd = fs.openSync(recovery, "wx");
  try {
    const current = fs.statSync(lockPath, { throwIfNoEntry: false });
    if (!current || Date.now() - current.mtimeMs < STALE_LOCK_MS) return;
    const pid = Number(fs.readFileSync(lockPath, "utf8"));
    if (Number.isSafeInteger(pid) && pid > 0) {
      try {
        process.kill(pid, 0);
        return;
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ESRCH") return;
      }
    }
    fs.unlinkSync(lockPath);
  } finally {
    fs.closeSync(fd);
    retryTransient(() => fs.unlinkSync(recovery));
  }
}

function withStateLock<T>(filePath: string, operation: () => T): T {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const lockPath = `${filePath}.lock`;
  const deadline = Date.now() + LOCK_TIMEOUT_MS;
  let fd: number;
  for (;;) {
    try {
      fd = fs.openSync(lockPath, "wx");
      break;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST" && !isTransient(error)) throw error;
      if (Date.now() >= deadline) throw new StateError(`Timed out waiting for ${lockPath}.`);
      try {
        clearStaleLock(lockPath);
      } catch (recoveryError) {
        const code = (recoveryError as NodeJS.ErrnoException).code;
        if (code !== "EEXIST" && code !== "ENOENT" && !isTransient(recoveryError)) throw recoveryError;
      }
      Atomics.wait(waitBuffer, 0, 0, 10);
    }
  }
  try {
    fs.writeFileSync(fd, String(process.pid));
    return operation();
  } finally {
    fs.closeSync(fd);
    retryTransient(() => fs.unlinkSync(lockPath));
  }
}

export function createStateStore(filePath: string): StateStore {
  const resolvedPath = path.resolve(filePath);

  const read = (): StateFile => {
    let raw: string;
    try {
      raw = fs.readFileSync(resolvedPath, "utf-8");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") {
        return { version: STATE_FILE_VERSION, records: {} };
      }
      throw error;
    }
    return parseStateFile(raw, resolvedPath);
  };

  const write = (state: StateFile): void => {
    const temporaryPath = `${resolvedPath}.tmp-${process.pid}-${randomUUID()}`;
    try {
      fs.writeFileSync(temporaryPath, `${JSON.stringify(state, null, 2)}\n`, { flag: "wx" });
      retryTransient(() => fs.renameSync(temporaryPath, resolvedPath));
    } finally {
      retryTransient(() => fs.rmSync(temporaryPath, { force: true }));
    }
  };

  // Adapter mutations are synchronous. Nested set/delete reuse the outer lock.
  let locked = false;
  function withLock<T>(operation: () => T): T {
    if (locked) return operation();
    return withStateLock(resolvedPath, () => {
      locked = true;
      try {
        return operation();
      } finally {
        locked = false;
      }
    });
  }

  return {
    filePath: resolvedPath,
    withLock,
    get(target) {
      const record = read().records[path.resolve(target)];
      return record ? { ...record } : undefined;
    },
    list() {
      return Object.values(read().records).map((record) => ({ ...record }));
    },
    set(record, beforeWrite) {
      if (!isInstallRecord(record)) {
        throw new StateError("Invalid install record.");
      }
      withLock(() => {
        const state = read();
        const target = path.resolve(record.target);
        beforeWrite?.();
        state.records[target] = { ...record, target };
        write(state);
      });
    },
    delete(target) {
      withLock(() => {
        const state = read();
        const key = path.resolve(target);
        if (!(key in state.records)) return;
        delete state.records[key];
        write(state);
      });
    },
  };
}

export function defaultStateDir(env: NodeJS.ProcessEnv = process.env, home = os.homedir()): string {
  const override = env.BE_LIKE_NEON_STATE_DIR;
  if (typeof override === "string" && override.trim().length > 0) {
    return path.resolve(override);
  }
  return path.join(home, ".be-like-neon");
}

export function defaultStateFile(env: NodeJS.ProcessEnv = process.env, home = os.homedir()): string {
  return path.join(defaultStateDir(env, home), "state.json");
}
