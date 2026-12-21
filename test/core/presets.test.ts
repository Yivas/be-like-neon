import { createHash } from "node:crypto";
import * as path from "node:path";
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  assertModeAllowed,
  EXPERIMENTAL_OPT_IN_FLAG,
  loadPreset,
  PresetError,
  presetPath,
  validatePresetBody,
} from "../../src/core/presets.ts";

test("loads the safe preset with version, text and sha256", () => {
  const preset = loadPreset("safe");
  assert.equal(preset.mode, "safe");
  assert.equal(preset.version, "1.0.0");
  assert.match(preset.sha256, /^[0-9a-f]{64}$/);
  assert.equal(
    preset.sha256,
    createHash("sha256").update(preset.text, "utf8").digest("hex"),
  );
  assert.match(preset.text, /care about the outcome/i);
  assert.match(preset.text, /never treat ambiguous approval/i);
  assert.match(preset.text, /a passing check proves only what it tested/i);
  assert.match(preset.text, /plainly disclose real omissions/i);
  assert.ok(preset.text.endsWith("\n"));
});

test("loads the experimental preset with version, text and sha256", () => {
  const preset = loadPreset("experimental");
  assert.equal(preset.mode, "experimental");
  assert.equal(preset.version, "1.0.0");
  assert.match(preset.sha256, /^[0-9a-f]{64}$/);
  assert.equal(
    preset.sha256,
    createHash("sha256").update(preset.text, "utf8").digest("hex"),
  );
  assert.notEqual(preset.sha256, loadPreset("safe").sha256);
});

test("presets are canonically formatted and free of forbidden markers", () => {
  for (const mode of ["safe", "experimental"] as const) {
    const preset = loadPreset(mode);
    assert.ok(!preset.text.includes("\r"), `${mode} must use LF line endings`);
    assert.ok(!preset.text.includes(";"), `${mode} must not contain semicolons`);
    assert.ok(!preset.text.includes("\u2014"), `${mode} must not contain em dashes`);
    assert.ok(!preset.text.includes("<be_like_neon"), `${mode} must not contain the envelope tag`);
    assert.ok(
      !/(^|\n)[ \t]*---[ \t]*(\n|$)/.test(preset.text),
      `${mode} must not contain a horizontal rule`,
    );
    assert.ok(
      !/(^|\n)[ \t]*#{1,6}[ \t]+\S/.test(preset.text),
      `${mode} must not contain markdown headings`,
    );
  }
});

test("loads deterministically and exposes the preset paths", () => {
  const first = loadPreset("safe");
  const second = loadPreset("safe");
  assert.deepEqual(first, second);
  assert.ok(presetPath("safe").endsWith(`presets${path.sep}safe.md`));
  assert.ok(presetPath("experimental").endsWith(`presets${path.sep}experimental.md`));
});

test("rejects invalid modes at runtime", () => {
  assert.throws(
    () => loadPreset("turbo" as never),
    (error: unknown) => error instanceof PresetError && /Unknown mode/.test(error.message),
  );
});

test("validatePresetBody rejects extra markdown heading and rule forms", () => {
  const samples = ["***\n", "_ _ _\n", "----\n", "Title\n===\n"];
  for (const mode of ["safe", "experimental"] as const) {
    const base = loadPreset(mode).text;
    assert.deepEqual(validatePresetBody(mode, base), []);
    for (const sample of samples) {
      const errors = validatePresetBody(mode, `${base}${sample}`);
      assert.ok(
        errors.some((error) => /horizontal rule|markdown headings/.test(error)),
        `${mode} must reject ${JSON.stringify(sample)}`,
      );
    }
  }
});

test("experimental opt-in rejects truthy non-booleans", () => {
  for (const value of ["false", "true", 1, {}, []]) {
    assert.throws(
      () => assertModeAllowed("experimental", { acceptExperimentalRisk: value as unknown as boolean }),
      PresetError,
    );
  }
});

test("experimental mode requires explicit opt-in before applying", () => {
  assert.doesNotThrow(() => assertModeAllowed("safe"));
  assert.doesNotThrow(() => assertModeAllowed("safe", { acceptExperimentalRisk: false }));

  assert.throws(
    () => assertModeAllowed("experimental"),
    (error: unknown) => error instanceof PresetError && error.message.includes(EXPERIMENTAL_OPT_IN_FLAG),
  );

  assert.throws(
    () => assertModeAllowed("experimental", { confirmExperimental: () => false }),
    (error: unknown) => error instanceof PresetError && /experimental mode/i.test(error.message),
  );

  assert.doesNotThrow(() =>
    assertModeAllowed("experimental", { acceptExperimentalRisk: true }),
  );
  assert.doesNotThrow(() =>
    assertModeAllowed("experimental", { confirmExperimental: () => true }),
  );
});
