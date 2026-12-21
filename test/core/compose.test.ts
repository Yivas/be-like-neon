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
  sha256Text,
  type RestoreInfo,
} from "../../src/core/compose.ts";
import { loadPreset } from "../../src/core/presets.ts";
import { createStateStore, defaultStateFile, StateError, type InstallRecord } from "../../src/core/state.ts";

const safe = loadPreset("safe");
const experimental = loadPreset("experimental");

function recordFor(target: string, restore: RestoreInfo): InstallRecord {
  return {
    target,
    mode: safe.mode,
    presetVersion: safe.version,
    presetHash: safe.sha256,
    owners: [{ adapterId: "test", scope: "project", root: path.dirname(target) }],
    fileSha256: blockFingerprint(""),
    ...restore,
  };
}

test("prepends a managed block to a new document and reports restore metadata", () => {
  const outcome = applyPreset(undefined, safe);
  assert.equal(outcome.changed, true);
  assert.ok(outcome.document.startsWith(`<be_like_neon mode="safe" v="1">\n`));
  assert.ok(outcome.document.endsWith("</be_like_neon>\n"));

  const block = findManagedBlock(outcome.document);
  assert.ok(block);
  assert.equal(block.start, 0);
  assert.equal(block.mode, "safe");
  assert.equal(block.version, "1");
  assert.match(block.body, /a passing check proves only what it tested/i);

  assert.equal(outcome.restore.fileExisted, false);
  assert.equal(outcome.restore.originalSha256, null);
  assert.equal(outcome.restore.addedPrefix, "");
  assert.equal(outcome.restore.addedSuffix, "");
});

test("applying the same preset twice is byte-for-byte idempotent", () => {
  const original = "# My rules\n\nKeep this.\n";
  const first = applyPreset(original, safe);
  const second = applyPreset(first.document, safe, { previousState: first.restore });
  const third = applyPreset(first.document, safe);

  assert.equal(second.document, first.document);
  assert.equal(third.document, first.document);
  assert.equal(second.changed, false);
  assert.equal(third.changed, false);
  assert.equal(first.document.split("<be_like_neon").length - 1, 1);
});

test("prepends the block at the top while preserving prior user content byte for byte", () => {
  const original = "User intro\nline 2";
  const outcome = applyPreset(original, safe);
  const block = findManagedBlock(outcome.document);
  assert.ok(block);
  assert.equal(block.start, 0);
  assert.equal(outcome.restore.addedSuffix, "");
  assert.equal(outcome.document.slice(block.end), original);
  assert.equal(removeManagedBlock(outcome.document, outcome.restore).document, original);
});

test("keeps leading YAML frontmatter before the managed block", () => {
  const original = "---\ntitle: Rules\n---\nBody text\n";
  const installed = applyPreset(original, safe);
  assert.ok(
    installed.document.startsWith(
      `---\ntitle: Rules\n---\n<be_like_neon mode="safe" v="1">\n`,
    ),
  );
  assert.ok(installed.document.endsWith("\nBody text\n"));
  const removal = removeManagedBlock(installed.document, installed.restore);
  assert.equal(removal.exact, true);
  assert.equal(removal.document, original);
  assert.equal(
    applyPreset(installed.document, experimental, { previousState: installed.restore }).restore
      .addedPrefix,
    "",
  );
});

test("stateless composition preserves leading blank lines and ignores YAML literals", () => {
  for (const eol of ["\n", "\r\n"] as const) {
    for (const header of ["", "---\nexample: |\n  ```\n---\n", "\uFEFF---\nexample: |\n  ~~~\n  <be_like_neon>\n...\n"]) {
      for (const body of ["Body\n", "\n\nBody\n"]) {
        const prefix = header.replaceAll("\n", eol);
        const suffix = body.replaceAll("\n", eol);
        const original = prefix + suffix;
        assert.equal(findManagedBlock(original), undefined);
        const first = applyPreset(original, safe);
        assert.equal(first.document, prefix + renderManagedBlock(safe, eol) + suffix);
        const second = applyPreset(first.document, safe);
        assert.equal(second.changed, false);
        assert.equal(second.document, first.document);
        assert.equal(removeManagedBlock(second.document).document, original);
      }
    }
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
    const bom = original.startsWith("\uFEFF") ? "\uFEFF" : "";
    const body = bom ? original.slice(1) : original;
    assert.equal(installed.document, `${bom}${renderManagedBlock(safe)}${body}`);
    const removal = removeManagedBlock(installed.document, installed.restore);
    assert.equal(removal.document, original);
    assert.equal(removal.exact, true);
  }
});

test("keeps an initial BOM outside managed block offsets", () => {
  const original = "\uFEFF" + renderManagedBlock(safe);
  const switched = applyPreset(original, experimental);
  assert.equal(switched.block.start, 1);
  assert.equal(switched.document, "\uFEFF" + renderManagedBlock(experimental));
  assert.equal(removeManagedBlock(switched.document, switched.restore).document, "\uFEFF");
});

test("migrates an appended legacy block to the top without duplicating it", () => {
  const original = "User rules\n";
  const legacy = `${original}\n${renderManagedBlock(safe)}`;
  assert.equal(removeManagedBlock(legacy).document, `${original}\n`);
  const stateless = applyPreset(legacy, experimental);
  assert.equal(stateless.document, `${renderManagedBlock(experimental)}${original}\n`);
  assert.equal(applyPreset(stateless.document, experimental).changed, false);
  const migrated = applyPreset(legacy, experimental, {
    previousState: {
      ...applyPreset(original, safe).restore,
      addedPrefix: "\n",
      originalSha256: sha256Text(original),
    },
  });
  assert.equal(migrated.document.split("<be_like_neon").length - 1, 1);
  assert.ok(migrated.document.startsWith(`<be_like_neon mode="experimental" v="1">\n`));
  assert.ok(migrated.document.endsWith(original));
  const removal = removeManagedBlock(migrated.document, migrated.restore);
  assert.equal(removal.document, original);
  assert.equal(removal.exact, true);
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
      "addedPrefix",
      "addedSuffix",
      "blockSha256",
      "eol",
      "fileExisted",
      "originalSha256",
    ]);
    store.set({
      target,
      mode: preset.mode,
      presetVersion: preset.version,
      presetHash: preset.sha256,
      owners: [{ adapterId: "test", scope: "project", root: dir }],
      fileSha256: blockFingerprint(outcome.document),
      ...outcome.restore,
    });
    const record = store.get(target);
    assert.equal(record?.mode, preset.mode);
    assert.equal(record?.presetVersion, preset.version);
    assert.equal(record?.presetHash, preset.sha256);
    document = outcome.document;
  }
});

test("switching modes replaces the managed block at the top", () => {
  const original = "Keep my rules.\n";
  const installed = applyPreset(original, safe);
  const switched = applyPreset(installed.document, experimental, {
    previousState: installed.restore,
  });

  assert.ok(switched.document.includes(`mode="experimental"`));
  assert.ok(!switched.document.includes(`mode="safe"`));
  assert.ok(switched.document.endsWith(original));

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
  const previousState = { ...installed.restore, addedSuffix: "\n" };
  const converted = `${renderManagedBlock(safe)}\nKeep\n`.replaceAll("\n", "\r\n");
  assert.equal(removeManagedBlock(converted, previousState).document, "Keep\r\n");
  const switched = applyPreset(converted, experimental, { previousState });
  assert.equal(switched.restore.addedSuffix, "");
  assert.equal(removeManagedBlock(switched.document, switched.restore).document, "Keep\r\n");
});

test("uninstall preserves user content appended after install", () => {
  const installed = applyPreset("Keep\n", safe);
  const edited = `${installed.document}Next\n`;
  const removal = removeManagedBlock(edited, installed.restore);
  assert.equal(removal.document, "Keep\nNext\n");
  assert.equal(removal.exact, false);
});

test("invalid recorded separators cannot erase user rules", (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "be-like-neon-lead-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const store = createStateStore(path.join(dir, "state.json"));
  const target = path.join(dir, "rules.md");
  const installed = applyPreset("User rules\n", safe);
  for (const bad of ["User rules\n\n", "\r\n", "\n\n\n"]) {
    const record: InstallRecord = {
      target,
      mode: safe.mode,
      presetVersion: safe.version,
      presetHash: safe.sha256,
      owners: [{ adapterId: "test", scope: "project", root: dir }],
      fileSha256: blockFingerprint(installed.document),
      ...installed.restore,
      addedPrefix: bad,
    };
    assert.throws(() => store.set(record), StateError);
    assert.equal(fs.existsSync(store.filePath), false);
    for (const document of [installed.document, "User rules\n"]) {
      assert.throws(() => removeManagedBlock(document, record), ComposeError);
      assert.throws(
        () => applyPreset(document, experimental, { previousState: record }),
        ComposeError,
      );
    }
    fs.writeFileSync(store.filePath, JSON.stringify({ version: 2, records: { [target]: record } }));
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
  assert.equal(removedWithoutNewline.document, "no trailing newline");
});

test("refuses to remove or overwrite a manually edited block without force", () => {
  const installed = applyPreset("# rules\n", safe);
  const edited = installed.document.replace(
    "A passing check proves only what it tested",
    "A passing check proves everything",
  );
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

  const reversed = "</be_like_neon>\n<be_like_neon mode=\"safe\" v=\"1\">\n";
  assert.throws(
    () => findManagedBlock(reversed),
    (error: unknown) => error instanceof ComposeError && /Unmatched/.test(error.message),
  );
});

test("preserves CRLF line endings across install, switch and uninstall", () => {
  const original = "# rules\r\nkeep\r\n";
  const installed = applyPreset(original, safe);
  assert.ok(installed.document.startsWith(`<be_like_neon mode="safe" v="1">\r\n`));
  assert.ok(installed.document.includes("\r\n</be_like_neon>\r\n"));
  assert.ok(installed.document.endsWith(`\r\n${original}`));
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
  const outcome = applyPreset(undefined, safe);
  const metadata = JSON.stringify({
    mode: safe.mode,
    presetVersion: safe.version,
    presetHash: safe.sha256,
    owners: [{ adapterId: "concurrent", scope: "project", root: dir }],
    fileSha256: blockFingerprint(outcome.document),
    ...outcome.restore,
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

test("state store rejects malformed hashes and owners before reads or writes", (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "be-like-neon-invalid-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const store = createStateStore(path.join(dir, "state.json"));
  const target = path.join(dir, "AGENTS.md");
  const record = recordFor(target, applyPreset("Original", safe).restore);
  const owner = record.owners[0];
  assert.ok(owner);
  const invalid = [
    ...["fileSha256", "blockSha256", "originalSha256", "presetHash"].flatMap(field =>
      ["", "oops", "A".repeat(64), "a".repeat(63), "x".repeat(64)].map(hash => ({ ...record, [field]: hash }))),
    ...["", "   ", " test", "test "].map(adapterId => ({ ...record, owners: [{ ...owner, adapterId }] })),
    { ...record, owners: [] },
    { ...record, owners: [owner, { ...owner }] },
    { ...record, owners: [{ ...owner, root: " " }] },
  ];
  for (const bad of invalid) {
    assert.throws(() => store.set(bad, () => assert.fail("must not touch target")), StateError);
    assert.deepEqual(fs.readdirSync(dir), []);
    const raw = JSON.stringify({ version: 2, records: { [target]: bad } });
    fs.writeFileSync(store.filePath, raw);
    assert.throws(() => store.list(), StateError);
    assert.throws(() => store.set(record, () => assert.fail("must not touch target")), StateError);
    assert.equal(fs.readFileSync(store.filePath, "utf8"), raw);
    fs.unlinkSync(store.filePath);
  }
});

test("state store persists install records and detects corrupt state", () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "be-like-neon-state-"));
  try {
    const stateFile = path.join(tempDir, "nested", "state.json");
    const store = createStateStore(stateFile);
    const target = path.join(tempDir, "AGENTS.md");
    const outcome = applyPreset("# rules\n", safe);
    const record = recordFor(target, outcome.restore);
    record.fileSha256 = blockFingerprint(outcome.document);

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
