import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { test } from "node:test";
import { promisify } from "node:util";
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

test("ignores managed markers inside Markdown fences", () => {
  const example = '<be_like_neon mode="safe" v="1">\nMy text\n</be_like_neon>';
  for (const [open, close] of [
    ["```xml", "```"],
    ["\uFEFF```xml", "```"],
    ["   ~~~~xml\n~~~\n````", "  ~~~~~  "],
    ["  ````\n```\n~~~~\n```` not a close", "   `````"],
  ] as const) {
    const original = `${open}\n${example}\n${close}\n`;
    assert.equal(findManagedBlock(original), undefined);
    assert.equal(removeManagedBlock(original).document, original);
    const installed = applyPreset(original, safe);
    assert.equal(installed.document, original + "\n" + renderManagedBlock(safe));
    const removal = removeManagedBlock(installed.document, installed.restore);
    assert.equal(removal.document, original);
    assert.equal(removal.exact, true);
  }
});

test("keeps an initial BOM outside managed block offsets", () => {
  const original = "\uFEFF" + renderManagedBlock(safe);
  const switched = applyPreset(original, experimental);
  assert.equal(switched.block.start, 1);
  assert.equal(switched.block.end, switched.document.length);
  assert.equal(switched.document, "\uFEFF" + renderManagedBlock(experimental));
  assert.equal(removeManagedBlock(switched.document, switched.restore).document, "\uFEFF");
});

test("restore excludes install metadata across persisted mode switches", (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "be-like-neon-switch-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const target = path.join(dir, "rules.md");
  const store = createStateStore(path.join(dir, "state.json"));
  let document = "Keep\n";
  for (const preset of [safe, experimental, safe]) {
    const previousState = store.get(target);
    const outcome = applyPreset(document, preset, previousState ? { previousState } : {});
    assert.deepEqual(Object.keys(outcome.restore).sort(), [
      "addedLead", "blockSha256", "eol", "fileExisted", "originalSha256",
    ]);
    store.set({
      target,
      mode: preset.mode,
      presetVersion: preset.version,
      presetHash: preset.sha256,
      ...outcome.restore,
    });
    const record = store.get(target);
    assert.equal(record?.mode, preset.mode);
    assert.equal(record?.presetVersion, preset.version);
    assert.equal(record?.presetHash, preset.sha256);
    document = outcome.document;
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

test("uninstall removes only complete separators after EOL conversion", () => {
  const installed = applyPreset("Keep\n", safe);
  const converted = installed.document.replaceAll("\n", "\r\n");
  assert.equal(removeManagedBlock(converted, installed.restore).document, "Keep\r\n");
  const switched = applyPreset(converted, experimental, { previousState: installed.restore });
  assert.equal(switched.restore.addedLead, "\r\n");
  assert.equal(removeManagedBlock(switched.document, switched.restore).document, "Keep\r\n");
});

test("uninstall preserves a line boundary before appended user text", () => {
  const installed = applyPreset("Keep", safe);
  const removal = removeManagedBlock(installed.document + "Next\n", installed.restore);
  assert.equal(removal.document, "Keep\nNext\n");
  assert.equal(removal.exact, false);
});

test("invalid recorded separators cannot erase user rules", (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "be-like-neon-lead-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const store = createStateStore(path.join(dir, "state.json"));
  const target = path.join(dir, "rules.md");
  const installed = applyPreset("User rules\n", safe);
  for (const addedLead of ["User rules\n\n", "\r\n", "\n\n\n"]) {
    const record = {
      target, mode: safe.mode, presetVersion: safe.version, presetHash: safe.sha256,
      ...installed.restore, addedLead,
    };
    assert.throws(() => store.set(record), StateError);
    assert.equal(fs.existsSync(store.filePath), false);
    for (const document of [installed.document, "User rules\n"]) {
      assert.throws(() => removeManagedBlock(document, record), ComposeError);
      assert.throws(() => applyPreset(document, experimental, { previousState: record }), ComposeError);
    }
    fs.writeFileSync(store.filePath, JSON.stringify({ version: 1, records: { [target]: record } }));
    assert.throws(() => store.get(target), StateError);
    fs.unlinkSync(store.filePath);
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

test("state store recovers a stale lock and retains 60 concurrent writes", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "be-like-neon-concurrent-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const store = createStateStore(path.join(dir, "state.json"));
  const lock = `${store.filePath}.lock`;
  fs.writeFileSync(lock, "");
  fs.utimesSync(lock, new Date(0), new Date(0));
  const moduleUrl = new URL("../../src/core/state.ts", import.meta.url).href;
  const metadata = JSON.stringify({
    mode: safe.mode, presetVersion: safe.version, presetHash: safe.sha256,
    ...applyPreset(undefined, safe).restore,
  });
  const script = `
    const { createStateStore } = await import(process.argv[1]);
    const store = createStateStore(process.argv[2]);
    const record = JSON.parse(process.argv[3]);
    for (let i = 0; i < 20; i++) {
      store.set({ ...record, target: process.pid + '-' + i });
    }
  `;
  const writes = await Promise.allSettled(Array.from({ length: 3 }, () =>
    promisify(execFile)(process.execPath, [
      "--input-type=module", "-e", script, moduleUrl, store.filePath, metadata,
    ], { cwd: dir }),
  ));
  for (const write of writes) {
    if (write.status === "rejected") throw write.reason;
    assert.equal(write.value.stdout, "");
  }
  assert.equal(store.list().length, 60);
  assert.deepEqual(fs.readdirSync(dir), ["state.json"]);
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
