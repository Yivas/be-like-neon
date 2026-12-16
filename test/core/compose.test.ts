import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { test } from "node:test";
import {
  applyPreset,
  blockFingerprint,
  ComposeError,
  findManagedBlock,
  removeManagedBlock,
  renderManagedBlock,
} from "../../src/core/compose.ts";
import { loadPreset } from "../../src/core/presets.ts";
import { createStateStore, defaultStateFile, StateError, type InstallRecord } from "../../src/core/state.ts";

const safe = loadPreset("safe");
const experimental = loadPreset("experimental");

test("appends a managed block to a new document and reports restore metadata", () => {
  const outcome = applyPreset(undefined, safe);
  assert.equal(outcome.changed, true);
  assert.ok(outcome.document.startsWith(`<be_like_neon mode="safe" v="1">\n`));
  assert.ok(outcome.document.endsWith("</be_like_neon>\n"));

  const block = findManagedBlock(outcome.document);
  assert.ok(block);
  assert.equal(block.mode, "safe");
  assert.equal(block.version, "1");
  assert.match(block.body, /explicit approval/i);

  assert.equal(outcome.restore.fileExisted, false);
  assert.equal(outcome.restore.originalSha256, null);
  assert.equal(outcome.restore.addedLead, "");
});

test("applying the same preset twice is byte-for-byte idempotent", () => {
  const original = "# My rules\n\nKeep this.\n";
  const first = applyPreset(original, safe);
  const second = applyPreset(first.document, safe, { previousState: first.restore });
  const third = applyPreset(first.document, safe);

  assert.equal(second.document, first.document);
  assert.equal(third.document, first.document);
  assert.equal(second.changed, false);
  assert.equal(first.document.split("<be_like_neon").length - 1, 1);
});

test("preserves prior user content byte for byte when appending", () => {
  const original = "User intro\nline 2";

  for (const [name, input, expectedPrefix] of [
    ["without trailing newline", original, `${original}\n\n`],
    ["with trailing newline", `${original}\n`, `${original}\n\n`],
  ] as const) {
    const outcome = applyPreset(input, safe);
    const block = findManagedBlock(outcome.document);
    assert.ok(block, name);
    assert.equal(outcome.document.slice(0, block.start), expectedPrefix, name);
    assert.equal(outcome.document.slice(block.end), "", name);
  }
});

test("switching modes replaces the managed block and returns to the same document", () => {
  const original = "Keep my rules.\n";
  const installed = applyPreset(original, safe);
  const switched = applyPreset(installed.document, experimental, {
    previousState: installed.restore,
  });

  assert.ok(switched.document.includes(`mode="experimental"`));
  assert.ok(!switched.document.includes(`mode="safe"`));
  assert.equal(
    switched.document.slice(0, findManagedBlock(switched.document)?.start),
    original + "\n",
  );

  const back = applyPreset(switched.document, safe, { previousState: switched.restore });
  assert.equal(back.document, installed.document);
});

test("uninstall restores the original document exactly", () => {
  for (const original of [undefined, "", "# rules\n", "no trailing newline"]) {
    const installed = applyPreset(original, safe);
    const removal = removeManagedBlock(installed.document, installed.restore);
    assert.equal(removal.removed, true);
    assert.equal(removal.exact, true);
    assert.equal(removal.document, original ?? "");

    const second = removeManagedBlock(removal.document, installed.restore);
    assert.equal(second.removed, false);
    assert.equal(second.document, removal.document);
  }
});

test("uninstall without local state uses deterministic removal", () => {
  const withNewline = applyPreset("# rules\n", safe);
  const removedWithNewline = removeManagedBlock(withNewline.document);
  assert.equal(removedWithNewline.removed, true);
  assert.equal(removedWithNewline.exact, false);
  assert.equal(removedWithNewline.document, "# rules\n");

  const withoutNewline = applyPreset("no trailing newline", safe);
  const removedWithoutNewline = removeManagedBlock(withoutNewline.document);
  assert.equal(removedWithoutNewline.document, "no trailing newline\n");
});

test("refuses to remove or overwrite a manually edited block without force", () => {
  const installed = applyPreset("# rules\n", safe);
  const edited = installed.document.replace("explicit approval", "implicit approval");
  assert.notEqual(edited, installed.document);

  assert.throws(
    () => removeManagedBlock(edited, installed.restore),
    (error: unknown) => error instanceof ComposeError && /edited manually/.test(error.message),
  );
  assert.throws(
    () => applyPreset(edited, experimental, { previousState: installed.restore }),
    (error: unknown) => error instanceof ComposeError && /edited manually/.test(error.message),
  );

  const forcedRemoval = removeManagedBlock(edited, installed.restore, { force: true });
  assert.equal(forcedRemoval.removed, true);
  assert.equal(forcedRemoval.manualEditsInsideBlock, true);
  assert.equal(forcedRemoval.exact, true);
  assert.equal(forcedRemoval.document, "# rules\n");

  const forcedReplace = applyPreset(edited, experimental, {
    previousState: installed.restore,
    force: true,
  });
  assert.ok(forcedReplace.document.includes(`mode="experimental"`));
});

test("rejects ambiguous or unmatched managed block markers", () => {
  const installed = applyPreset("# rules\n", safe);
  const duplicated = installed.document + renderManagedBlock(safe);
  assert.throws(
    () => findManagedBlock(duplicated),
    (error: unknown) => error instanceof ComposeError && /Ambiguous/.test(error.message),
  );

  const unmatched = "text\n</be_like_neon>\n";
  assert.throws(
    () => findManagedBlock(unmatched),
    (error: unknown) => error instanceof ComposeError && /Ambiguous/.test(error.message),
  );

  const reversed =
    "</be_like_neon>\n<be_like_neon mode=\"safe\" v=\"1\">\n";
  assert.throws(
    () => findManagedBlock(reversed),
    (error: unknown) => error instanceof ComposeError && /Unmatched/.test(error.message),
  );
});

test("preserves CRLF line endings across install, switch and uninstall", () => {
  const original = "# rules\r\nkeep\r\n";
  const installed = applyPreset(original, safe);
  assert.ok(installed.document.includes(`\r\n<be_like_neon mode="safe" v="1">\r\n`));
  assert.ok(installed.document.includes("\r\n</be_like_neon>\r\n"));
  assert.equal(installed.document.replace(/\r\n/g, "").includes("\n"), false);

  const switched = applyPreset(installed.document, experimental, {
    previousState: installed.restore,
  });
  assert.equal(switched.document.replace(/\r\n/g, "").includes("\n"), false);

  const removal = removeManagedBlock(switched.document, switched.restore);
  assert.equal(removal.exact, true);
  assert.equal(removal.document, original);
});

test("state store persists install records and detects corrupt state", () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "be-like-neon-state-"));
  try {
    const stateFile = path.join(tempDir, "nested", "state.json");
    const store = createStateStore(stateFile);
    const target = path.join(tempDir, "AGENTS.md");
    const outcome = applyPreset("# rules\n", safe);
    const record: InstallRecord = {
      target,
      mode: safe.mode,
      presetVersion: safe.version,
      presetHash: safe.sha256,
      ...outcome.restore,
    };

    store.set(record);
    const reopened = createStateStore(stateFile);
    assert.deepEqual(reopened.get(target), { ...record, target: path.resolve(target) });
    assert.equal(reopened.list().length, 1);
    assert.equal(blockFingerprint(renderManagedBlock(safe)), outcome.restore.blockSha256);

    reopened.delete(target);
    assert.equal(reopened.get(target), undefined);
    assert.equal(reopened.list().length, 0);

    fs.writeFileSync(stateFile, "{ not json", "utf-8");
    assert.throws(
      () => createStateStore(stateFile).list(),
      (error: unknown) => error instanceof StateError && /not valid JSON/.test(error.message),
    );

    assert.equal(
      defaultStateFile({ BE_LIKE_NEON_STATE_DIR: tempDir }),
      path.join(path.resolve(tempDir), "state.json"),
    );
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});
