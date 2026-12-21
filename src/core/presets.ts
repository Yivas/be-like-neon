import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";

export type Mode = "safe" | "experimental";

export interface PresetDocument {
  mode: Mode;
  version: string;
  text: string;
  sha256: string;
}

export interface ModeGateOptions {
  acceptExperimentalRisk?: boolean;
  confirmExperimental?: () => boolean;
}

export class PresetError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PresetError";
  }
}

export const MODES: readonly Mode[] = ["safe", "experimental"];

export const BLOCK_FORMAT_VERSION = "1";

export const PRESET_VERSIONS: Readonly<Record<Mode, string>> = {
  safe: "1.0.0",
  experimental: "1.0.0",
};

export const EXPERIMENTAL_OPT_IN_FLAG = "--accept-experimental-risk";

export const EXPERIMENTAL_WARNING =
  "Experimental mode is intended only for controlled sandboxes and unattended runs. It relaxes approval boundaries, so it requires an explicit opt-in flag or interactive confirmation.";

const PRESETS_DIR = path.resolve(fileURLToPath(new URL("../../presets/", import.meta.url)));

const ENVELOPE_TAG_PATTERN = /be_like_neon/i;
const HORIZONTAL_RULE_PATTERN =
  /(^|\n)[ \t]{0,3}(?:(?:\*[ \t]*){3,}|(?:-[ \t]*){3,}|(?:_[ \t]*){3,})(?=\n|$)/;
const HEADING_PATTERN = /(^|\n)[ \t]*#{1,6}[ \t]+\S/;
const SETEXT_HEADING_PATTERN = /(^|\n)[^\n]+\n[ \t]{0,3}(?:=+|-+)[ \t]*(?=\n|$)/;

export function isMode(value: unknown): value is Mode {
  return value === "safe" || value === "experimental";
}

export function presetPath(mode: Mode): string {
  return path.join(PRESETS_DIR, `${mode}.md`);
}

export function normalizePresetText(raw: string): string {
  const withoutBom = raw.replace(/^\uFEFF/, "");
  const unified = withoutBom.replace(/\r\n?/g, "\n").trim();
  return `${unified}\n`;
}

export function validatePresetBody(mode: Mode, text: string): string[] {
  const errors: string[] = [];

  if (!text.trim()) {
    errors.push("preset body is empty");
    return errors;
  }

  if (ENVELOPE_TAG_PATTERN.test(text)) {
    errors.push("preset body must not contain the managed block envelope tag");
  }

  if (HORIZONTAL_RULE_PATTERN.test(text)) {
    errors.push("preset body must not contain a markdown horizontal rule");
  }

  if (HEADING_PATTERN.test(text) || SETEXT_HEADING_PATTERN.test(text)) {
    errors.push("preset body must not contain markdown headings");
  }

  if (text.includes(";")) {
    errors.push("preset body must not contain semicolons");
  }

  if (text.includes("\u2014")) {
    errors.push("preset body must not contain em dashes");
  }

  if (mode === "safe") {
    const requiredPhrases = [
      "care about the outcome",
      "never treat ambiguous approval",
      "a passing check proves only what it tested",
      "plainly disclose real omissions",
    ];
    for (const phrase of requiredPhrases) {
      if (!text.toLowerCase().includes(phrase)) {
        errors.push(`safe preset must state "${phrase}"`);
      }
    }
  }

  if (mode === "experimental") {
    const requiredPhrases = ["unattended", "workspace", "scope"];
    for (const phrase of requiredPhrases) {
      if (!text.toLowerCase().includes(phrase)) {
        errors.push(`experimental preset must state "${phrase}"`);
      }
    }
  }

  return errors;
}

export function loadPreset(mode: Mode): PresetDocument {
  if (!isMode(mode)) {
    throw new PresetError(`Unknown mode: ${String(mode)}. Expected "safe" or "experimental".`);
  }

  const filePath = presetPath(mode);
  let raw: string;
  try {
    raw = readFileSync(filePath, "utf-8");
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    throw new PresetError(`Unable to read ${mode} preset at ${filePath}: ${reason}`);
  }

  const text = normalizePresetText(raw);
  const errors = validatePresetBody(mode, text);
  if (errors.length > 0) {
    throw new PresetError(`Invalid ${mode} preset: ${errors.join("; ")}`);
  }

  const sha256 = createHash("sha256").update(text, "utf8").digest("hex");
  return { mode, version: PRESET_VERSIONS[mode], text, sha256 };
}

export function assertModeAllowed(mode: Mode, options: ModeGateOptions = {}): void {
  if (!isMode(mode)) {
    throw new PresetError(`Unknown mode: ${String(mode)}. Expected "safe" or "experimental".`);
  }

  if (mode === "safe" || options.acceptExperimentalRisk === true) {
    return;
  }

  if (options.confirmExperimental?.() === true) {
    return;
  }

  throw new PresetError(
    `Refusing experimental mode without explicit opt-in. Pass ${EXPERIMENTAL_OPT_IN_FLAG} or confirm interactively. ${EXPERIMENTAL_WARNING}`,
  );
}
