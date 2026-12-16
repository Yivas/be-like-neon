import * as fs from "node:fs";
import * as path from "node:path";
import type { Scope } from "../core/adapter.ts";
import { blockFingerprint, renderManagedBlock } from "../core/compose.ts";
import { loadPreset, type Mode } from "../core/presets.ts";
import type { InstallRecord, StateStore } from "../core/state.ts";

export function findOwnedRecord(
  store: StateStore,
  adapterId: string,
  scope: Scope,
): InstallRecord | undefined {
  const matches = store
    .list()
    .filter((record) => record.scope === scope && record.owners.includes(adapterId))
    .sort((left, right) => left.target.localeCompare(right.target));
  return matches[0];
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

export function scopeBaseDirectory(
  options: { scope: Scope; directory: string | undefined },
  deps: { home: string },
): string {
  if (options.directory) return path.resolve(options.directory);
  if (options.scope === "project") return process.cwd();
  return deps.home;
}
