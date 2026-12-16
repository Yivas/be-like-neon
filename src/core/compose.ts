import { createHash } from "node:crypto";
import { BLOCK_FORMAT_VERSION, isMode, type Mode, type PresetDocument } from "./presets.ts";

export type Eol = "\n" | "\r\n";

export interface RestoreInfo {
  eol: Eol;
  fileExisted: boolean;
  originalSha256: string | null;
  addedPrefix: string;
  addedSuffix: string;
  blockSha256: string;
}

export interface ManagedBlockInfo {
  start: number;
  end: number;
  openTag: string;
  mode: Mode | undefined;
  version: string | undefined;
  body: string;
  eol: Eol;
}

export interface ComposeOutcome {
  document: string;
  changed: boolean;
  block: ManagedBlockInfo;
  restore: RestoreInfo;
}

export interface ApplyOptions {
  previousState?: RestoreInfo;
  force?: boolean;
}

export interface RemoveOutcome {
  document: string;
  removed: boolean;
  exact: boolean;
  manualEditsInsideBlock: boolean;
}

export interface RemoveOptions {
  force?: boolean;
}

export class ComposeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ComposeError";
  }
}

const OPEN_TAG_PATTERN = /^<be_like_neon(\s[^<>]*)?>$/;
const CLOSE_TAG_PATTERN = /^<\/be_like_neon>$/;
const MODE_ATTRIBUTE_PATTERN = /\bmode="([^"]*)"/;
const VERSION_ATTRIBUTE_PATTERN = /\bv="([^"]*)"/;

interface LineInfo {
  content: string;
  start: number;
  end: number;
  next: number;
}

function readLineAt(text: string, index: number): LineInfo | undefined {
  if (index >= text.length) return undefined;
  const newline = text.indexOf("\n", index);
  if (newline === -1) {
    return { content: text.slice(index), start: index, end: text.length, next: text.length };
  }
  const end = newline > index && text[newline - 1] === "\r" ? newline - 1 : newline;
  return { content: text.slice(index, end), start: index, end, next: newline + 1 };
}

function* scanLines(text: string): Generator<LineInfo> {
  let index = text.startsWith("\uFEFF") ? 1 : 0;
  while (index < text.length) {
    const line = readLineAt(text, index);
    if (!line) return;
    yield line;
    if (line.next <= index) return;
    index = line.next;
  }
}

export function sha256Text(text: string): string {
  return createHash("sha256").update(text, "utf8").digest("hex");
}

export function blockFingerprint(blockText: string): string {
  return sha256Text(blockText.replace(/\r\n/g, "\n"));
}

export function detectEol(text: string): Eol {
  return text.includes("\r\n") ? "\r\n" : "\n";
}

function convertEol(text: string, eol: Eol): string {
  const normalized = text.replace(/\r\n?/g, "\n");
  return eol === "\n" ? normalized : normalized.replace(/\n/g, "\r\n");
}

export function isValidSeparator(value: unknown, eol: Eol): boolean {
  return (
    (eol === "\n" || eol === "\r\n") &&
    (value === "" || value === eol || value === eol + eol)
  );
}

function validateRestoreInfo(restore?: RestoreInfo): void {
  if (!restore) return;
  if (
    !isValidSeparator(restore.addedPrefix, restore.eol) ||
    !isValidSeparator(restore.addedSuffix, restore.eol)
  ) {
    throw new ComposeError("Invalid recorded separator for the managed block.");
  }
}

export function renderManagedBlock(preset: PresetDocument, eol: Eol = "\n"): string {
  const body = convertEol(preset.text, eol);
  return `<be_like_neon mode="${preset.mode}" v="${BLOCK_FORMAT_VERSION}">${eol}${body}</be_like_neon>${eol}`;
}

export function findManagedBlock(document: string): ManagedBlockInfo | undefined {
  const opens: LineInfo[] = [];
  const closes: LineInfo[] = [];
  let fence: string | undefined;

  for (const line of scanLines(document)) {
    const marker = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line.content);
    const run = marker?.[1];
    const rest = marker?.[2] ?? "";
    if (fence) {
      if (run?.startsWith(fence) && /^[ \t]*$/.test(rest)) fence = undefined;
      continue;
    }
    if (run && !(run.startsWith("`") && rest.includes("`"))) {
      fence = run;
      continue;
    }
    if (OPEN_TAG_PATTERN.test(line.content)) {
      opens.push(line);
    } else if (CLOSE_TAG_PATTERN.test(line.content)) {
      closes.push(line);
    }
  }

  if (opens.length === 0 && closes.length === 0) {
    return undefined;
  }

  if (opens.length !== 1 || closes.length !== 1) {
    throw new ComposeError(
      "Ambiguous managed block markers: expected exactly one <be_like_neon> open line and one </be_like_neon> close line.",
    );
  }

  const open = opens[0];
  const close = closes[0];
  if (!open || !close || close.start < open.start) {
    throw new ComposeError("Unmatched managed block markers: close tag appears before open tag.");
  }

  const openLineEnding = document.slice(open.end, open.next);
  const eol: Eol = openLineEnding === "\r\n" ? "\r\n" : detectEol(document);
  const modeValue = MODE_ATTRIBUTE_PATTERN.exec(open.content)?.[1];
  const versionValue = VERSION_ATTRIBUTE_PATTERN.exec(open.content)?.[1];

  return {
    start: open.start,
    end: close.next,
    openTag: open.content,
    mode: isMode(modeValue) ? modeValue : undefined,
    version: versionValue,
    body: document.slice(open.next, close.start),
    eol,
  };
}

function findFrontmatterEnd(text: string, start: number): number | undefined {
  const first = readLineAt(text, start);
  if (!first || first.content !== "---" || first.next <= first.end) return undefined;
  let index = first.next;
  while (index < text.length) {
    const line = readLineAt(text, index);
    if (!line) return undefined;
    if (line.content === "---" || line.content === "...") {
      return line.next;
    }
    if (line.next <= index) return undefined;
    index = line.next;
  }
  return undefined;
}

export function canonicalInsertionIndex(text: string): number {
  const bomEnd = text.startsWith("\uFEFF") ? 1 : 0;
  const frontmatterEnd = findFrontmatterEnd(text, bomEnd);
  return frontmatterEnd ?? bomEnd;
}

function insertAtCanonicalTop(
  base: string,
  renderedBlock: string,
  eol: Eol,
): { document: string; addedPrefix: string; addedSuffix: string } {
  const slot = canonicalInsertionIndex(base);
  const prefixSlice = base.slice(0, slot);
  const addedPrefix =
    prefixSlice.length > 0 &&
    prefixSlice !== "\uFEFF" &&
    !prefixSlice.endsWith("\n")
      ? eol
      : "";
  const afterSlot = base.slice(slot);
  const addedSuffix =
    afterSlot.length === 0 || /^(\r\n|\n)/.test(afterSlot) ? "" : eol;
  const document =
    prefixSlice + addedPrefix + renderedBlock + addedSuffix + afterSlot;
  return { document, addedPrefix, addedSuffix };
}

function detachManagedBlock(
  document: string,
  block: ManagedBlockInfo,
  restore?: RestoreInfo,
): string {
  const eol = detectEol(document);
  let before = document.slice(0, block.start);
  let after = document.slice(block.end);

  if (restore) {
    const prefix = convertEol(restore.addedPrefix, eol);
    const suffix = convertEol(restore.addedSuffix, eol);
    if (prefix.length > 0 && before.endsWith(prefix)) {
      before = before.slice(0, -prefix.length);
    }
    if (suffix.length > 0 && after.startsWith(suffix)) {
      after = after.slice(suffix.length);
    }
  } else if (block.start === canonicalInsertionIndex(document)) {
    if (after.startsWith("\r\n")) {
      after = after.slice(2);
    } else if (after.startsWith("\n")) {
      after = after.slice(1);
    }
  } else if (block.end === document.length) {
    if (before.endsWith("\r\n")) {
      before = before.slice(0, -2);
    } else if (before.endsWith("\n")) {
      before = before.slice(0, -1);
    }
  }

  const beforeHasContent = before.length > 0 && before !== "\uFEFF";
  if (
    beforeHasContent &&
    after.length > 0 &&
    !before.endsWith("\n") &&
    !after.startsWith("\n")
  ) {
    return before + eol + after;
  }
  return before + after;
}

export function applyPreset(
  existingDocument: string | undefined,
  preset: PresetDocument,
  options: ApplyOptions = {},
): ComposeOutcome {
  const previousState = options.previousState;
  validateRestoreInfo(previousState);
  const source = existingDocument ?? "";
  const existingBlock = findManagedBlock(source);

  let base: string;
  let eol: Eol;
  let fileExisted: boolean;
  let originalSha256: string | null;

  if (existingBlock) {
    const currentBlockText = source.slice(existingBlock.start, existingBlock.end);
    if (
      previousState &&
      previousState.blockSha256 !== blockFingerprint(currentBlockText) &&
      !options.force
    ) {
      throw new ComposeError(
        "Managed block content was edited manually. Re-run with force to overwrite it.",
      );
    }
    base = detachManagedBlock(source, existingBlock, previousState);
    eol = detectEol(base.length > 0 ? base : source);
    fileExisted = previousState?.fileExisted ?? true;
    originalSha256 = previousState
      ? previousState.originalSha256
      : sha256Text(base);
  } else {
    base = source;
    eol = detectEol(source);
    fileExisted = existingDocument !== undefined;
    originalSha256 = existingDocument === undefined ? null : sha256Text(source);
  }

  const rendered = renderManagedBlock(preset, eol);
  const insertion = insertAtCanonicalTop(base, rendered, eol);
  const block = findManagedBlock(insertion.document);
  if (!block) {
    throw new ComposeError("Composed document is missing the managed block.");
  }

  const restore: RestoreInfo = {
    eol,
    fileExisted,
    originalSha256,
    addedPrefix: insertion.addedPrefix,
    addedSuffix: insertion.addedSuffix,
    blockSha256: blockFingerprint(rendered),
  };

  return {
    document: insertion.document,
    changed: insertion.document !== source,
    block,
    restore,
  };
}

export function removeManagedBlock(
  currentDocument: string,
  restore?: RestoreInfo,
  options: RemoveOptions = {},
): RemoveOutcome {
  validateRestoreInfo(restore);
  const block = findManagedBlock(currentDocument);
  if (!block) {
    return {
      document: currentDocument,
      removed: false,
      exact: false,
      manualEditsInsideBlock: false,
    };
  }

  const currentBlockText = currentDocument.slice(block.start, block.end);
  const manualEditsInsideBlock =
    restore !== undefined && restore.blockSha256 !== blockFingerprint(currentBlockText);
  if (manualEditsInsideBlock && !options.force) {
    throw new ComposeError(
      "Managed block content was edited manually. Re-run with force to remove it.",
    );
  }

  const document = detachManagedBlock(currentDocument, block, restore);
  const exact = restore
    ? restore.fileExisted
      ? restore.originalSha256 !== null && sha256Text(document) === restore.originalSha256
      : document.length === 0
    : false;

  return { document, removed: true, exact, manualEditsInsideBlock };
}
