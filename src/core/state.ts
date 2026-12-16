import { randomUUID } from "node:crypto";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { isValidSeparator, type RestoreInfo } from "./compose.ts";
import type { Scope } from "./adapter.ts";
import { isMode, type Mode } from "./presets.ts";

export interface InstallRecord extends RestoreInfo {
  target: string;
  mode: Mode;
  presetVersion: string;
  presetHash: string;
  scope: Scope;
  owners: string[];
  fileSha256: string;
}

export interface StateStore {
  readonly filePath: string;
  get(target: string): InstallRecord | undefined;
  list(): InstallRecord[];
  set(record: InstallRecord): void;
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

function isInstallRecord(value: unknown): value is InstallRecord {
  if (!value || typeof value !== "object") return false;
  const record = value as Record<string, unknown>;
  const owners = record.owners;
  return (
    typeof record.target === "string" &&
    isMode(record.mode) &&
    typeof record.presetVersion === "string" &&
    typeof record.presetHash === "string" &&
    isScope(record.scope) &&
    Array.isArray(owners) &&
    owners.length > 0 &&
    owners.every((owner) => typeof owner === "string" && owner.length > 0) &&
    isEol(record.eol) &&
    typeof record.fileExisted === "boolean" &&
    (record.originalSha256 === null || typeof record.originalSha256 === "string") &&
    isValidSeparator(record.addedPrefix, record.eol) &&
    isValidSeparator(record.addedSuffix, record.eol) &&
    typeof record.blockSha256 === "string" &&
    typeof record.fileSha256 === "string"
  );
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
  if (file.version !== STATE_FILE_VERSION) {
    throw new StateError(
      `State file ${filePath} has unsupported version ${String(file.version)}.`,
    );
  }

  if (!file.records || typeof file.records !== "object" || Array.isArray(file.records)) {
    throw new StateError(`State file ${filePath} is missing a records object.`);
  }

  const records: Record<string, InstallRecord> = {};
  for (const [key, value] of Object.entries(file.records as Record<string, unknown>)) {
    if (!isInstallRecord(value)) {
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

function withStateLock(filePath: string, operation: () => void): void {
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
    operation();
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

  return {
    filePath: resolvedPath,
    get(target) {
      const record = read().records[path.resolve(target)];
      return record ? { ...record } : undefined;
    },
    list() {
      return Object.values(read().records).map((record) => ({ ...record }));
    },
    set(record) {
      if (!isInstallRecord(record)) {
        throw new StateError("Invalid install record.");
      }
      withStateLock(resolvedPath, () => {
        const state = read();
        const target = path.resolve(record.target);
        state.records[target] = { ...record, target };
        write(state);
      });
    },
    delete(target) {
      withStateLock(resolvedPath, () => {
        const state = read();
        const key = path.resolve(target);
        if (!(key in state.records)) return;
        delete state.records[key];
        write(state);
      });
    },
  };
}

export function defaultStateDir(env: NodeJS.ProcessEnv = process.env): string {
  const override = env.BE_LIKE_NEON_STATE_DIR;
  if (typeof override === "string" && override.trim().length > 0) {
    return path.resolve(override);
  }
  return path.join(os.homedir(), ".be-like-neon");
}

export function defaultStateFile(env: NodeJS.ProcessEnv = process.env): string {
  return path.join(defaultStateDir(env), "state.json");
}
