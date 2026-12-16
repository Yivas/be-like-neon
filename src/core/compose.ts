import { createHash } from "node:crypto";
import { BLOCK_FORMAT_VERSION, isMode, type Mode, type PresetDocument } from "./presets.ts";

export type Eol = "\n" | "\r\n";

export interface RestoreInfo {
  eol: Eol;
  fileExisted: boolean;
  originalSha256: string | null;
  addedLead: string;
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

function* scanLines(text: string): Generator<LineInfo> {
  let index = 0;
  while (index < text.length) {
    const newline = text.indexOf("\n", index);
    if (newline === -1) {
      yield { content: text.slice(index), start: index, end: text.length, next: text.length };
      return;
    }
    const end = newline > index && text[newline - 1] === "\r" ? newline - 1 : newline;
    yield { content: text.slice(index, end), start: index, end, next: newline + 1 };
    index = newline + 1;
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

export function renderManagedBlock(preset: PresetDocument, eol: Eol = "\n"): string {
  const body = convertEol(preset.text, eol);
  return `<be_like_neon mode="${preset.mode}" v="${BLOCK_FORMAT_VERSION}">${eol}${body}</be_like_neon>${eol}`;
}

export function findManagedBlock(document: string): ManagedBlockInfo | undefined {
  const opens: LineInfo[] = [];
  const closes: LineInfo[] = [];

  for (const line of scanLines(document)) {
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

function deterministicCandidate(document: string, block: ManagedBlockInfo): string {
  let before = document.slice(0, block.start);
  const after = document.slice(block.end);
  if (block.end === document.length) {
    if (before.endsWith("\r\n")) {
      before = before.slice(0, -2);
    } else if (before.endsWith("\n")) {
      before = before.slice(0, -1);
    }
  }
  return before + after;
}

export function applyPreset(
  existingDocument: string | undefined,
  preset: PresetDocument,
  options: ApplyOptions = {},
): ComposeOutcome {
  const source = existingDocument ?? "";
  const existingBlock = findManagedBlock(source);
  const previousState = options.previousState;

  if (existingBlock) {
    const currentBlockText = source.slice(existingBlock.start, existingBlock.end);
    const currentFingerprint = blockFingerprint(currentBlockText);
    if (previousState && previousState.blockSha256 !== currentFingerprint && !options.force) {
      throw new ComposeError(
        "Managed block content was edited manually. Re-run with force to overwrite it.",
      );
    }

    const eol = existingBlock.eol;
    const replacement = renderManagedBlock(preset, eol);
    const document =
      source.slice(0, existingBlock.start) + replacement + source.slice(existingBlock.end);
    const block = findManagedBlock(document);
    if (!block) {
      throw new ComposeError("Composed document is missing the managed block.");
    }

    const restore: RestoreInfo = previousState
      ? { ...previousState, eol, blockSha256: blockFingerprint(replacement) }
      : {
          eol,
          fileExisted: true,
          originalSha256: sha256Text(deterministicCandidate(source, existingBlock)),
          addedLead: "",
          blockSha256: blockFingerprint(replacement),
        };

    return { document, changed: document !== source, block, restore };
  }

  const eol = detectEol(source);
  const rendered = renderManagedBlock(preset, eol);
  const lead = source.length === 0 ? "" : source.endsWith("\n") ? eol : eol + eol;
  const document = source + lead + rendered;
  const block = findManagedBlock(document);
  if (!block) {
    throw new ComposeError("Composed document is missing the managed block.");
  }

  const restore: RestoreInfo = {
    eol,
    fileExisted: existingDocument !== undefined,
    originalSha256: existingDocument === undefined ? null : sha256Text(source),
    addedLead: lead,
    blockSha256: blockFingerprint(rendered),
  };

  return { document, changed: document !== source, block, restore };
}

export function removeManagedBlock(
  currentDocument: string,
  restore?: RestoreInfo,
  options: RemoveOptions = {},
): RemoveOutcome {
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

  let removeStart = block.start;
  let usedRecordedLead = false;
  if (
    restore &&
    restore.addedLead.length > 0 &&
    block.start >= restore.addedLead.length &&
    currentDocument.slice(block.start - restore.addedLead.length, block.start) ===
      restore.addedLead
  ) {
    removeStart = block.start - restore.addedLead.length;
    usedRecordedLead = true;
  }

  let before = currentDocument.slice(0, removeStart);
  const after = currentDocument.slice(block.end);
  if (!usedRecordedLead && block.end === currentDocument.length) {
    if (before.endsWith("\r\n")) {
      before = before.slice(0, -2);
    } else if (before.endsWith("\n")) {
      before = before.slice(0, -1);
    }
  }

  const document = before + after;
  const exact = restore
    ? restore.fileExisted
      ? restore.originalSha256 !== null && sha256Text(document) === restore.originalSha256
      : document.length === 0
    : false;

  return { document, removed: true, exact, manualEditsInsideBlock };
}
