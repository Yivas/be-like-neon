import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { test } from "node:test";
import type { AdapterContract, ModeOptions } from "../../src/core/adapter.ts";
import { PresetError } from "../../src/core/presets.ts";
import { createStateStore } from "../../src/core/state.ts";
import { ARTIFACT_HEADER } from "../../src/adapters/artifact.ts";
import { createClaudeCodeAdapter } from "../../src/adapters/claude-code.ts";
import { createCodexAdapter } from "../../src/adapters/codex-cli.ts";
import { createGeminiCliAdapter } from "../../src/adapters/gemini-cli.ts";
import { createMistralVibeAdapter } from "../../src/adapters/mistral-vibe.ts";
import { createOpenCodeAdapter } from "../../src/adapters/opencode.ts";
import { createPiAdapter } from "../../src/adapters/pi.ts";
import { defaultAdapterDeps, type AdapterDeps } from "../../src/adapters/deps.ts";

interface HarnessCase {
  id: string;
  create: (deps: AdapterDeps) => AdapterContract;
  artifact: boolean;
}

const HARNESSES: HarnessCase[] = [
  { id: "mistral-vibe", create: createMistralVibeAdapter, artifact: false },
  { id: "claude-code", create: createClaudeCodeAdapter, artifact: false },
  { id: "codex", create: createCodexAdapter, artifact: false },
  { id: "opencode", create: createOpenCodeAdapter, artifact: true },
  { id: "gemini-cli", create: createGeminiCliAdapter, artifact: false },
  { id: "pi", create: createPiAdapter, artifact: true },
];

function makeWorkspace(): {
  root: string;
  home: string;
  project: string;
  deps: AdapterDeps;
} {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "be-like-neon-contract-"));
  const home = path.join(root, "home");
  const project = path.join(root, "project");
  fs.mkdirSync(home, { recursive: true });
  fs.mkdirSync(project, { recursive: true });
  const deps = defaultAdapterDeps({
    home,
    env: {},
    stateFile: path.join(root, "state.json"),
  });
  return { root, home, project, deps };
}

function options(directory: string, scope: "project" | "global"): ModeOptions {
  return {
    scope,
    directory,
    dryRun: false,
    force: false,
    mode: "safe",
    acceptExperimentalRisk: true,
  };
}

test("detection recognizes harness-specific markers and stays false on empty homes", () => {
  const { root, home, project } = makeWorkspace();
  try {
    const emptyDeps = defaultAdapterDeps({
      home,
      env: {},
      stateFile: path.join(root, "state.json"),
    });
    for (const harness of HARNESSES) {
      const adapter = harness.create(emptyDeps);
      assert.equal(
        adapter.detect({ scope: "global", directory: home }),
        false,
        `${harness.id} global detection should be false on empty home`,
      );
      assert.equal(
        adapter.detect({ scope: "project", directory: project }),
        false,
        `${harness.id} project detection should be false on empty project`,
      );
    }

    const globalMarkers = [
      path.join(home, ".vibe"),
      path.join(home, ".claude"),
      path.join(home, ".codex"),
      path.join(home, ".config", "opencode"),
      path.join(home, ".gemini"),
      path.join(home, ".pi", "agent"),
    ];
    for (const marker of globalMarkers) fs.mkdirSync(marker, { recursive: true });
    for (const harness of HARNESSES) {
      assert.equal(
        harness.create(emptyDeps).detect({ scope: "global", directory: home }),
        true,
        `${harness.id} global detection should be true`,
      );
    }

    const projectMarkers = [
      path.join(project, ".vibe"),
      path.join(project, ".claude"),
      path.join(project, "AGENTS.override.md"),
      path.join(project, ".opencode"),
      path.join(project, "GEMINI.md"),
      path.join(project, ".pi"),
    ];
    for (const marker of projectMarkers) {
      if (path.extname(marker)) fs.writeFileSync(marker, "# rules\n", "utf-8");
      else fs.mkdirSync(marker, { recursive: true });
    }
    for (const harness of HARNESSES) {
      assert.equal(
        harness.create(emptyDeps).detect({ scope: "project", directory: project }),
        true,
        `${harness.id} project detection should be true`,
      );
    }
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

for (const harness of HARNESSES) {
  test(`contract: ${harness.id} installs, is idempotent, switches, dry-runs and uninstalls`, async () => {
    const { root, project, deps } = makeWorkspace();
    try {
      const adapter = harness.create(deps);
      const base = options(project, "project");
      const store = createStateStore(deps.stateFile);

      const preview = await adapter.install({ ...base, dryRun: true });
      assert.ok(preview.target);
      assert.equal(fs.existsSync(preview.target), false);
      assert.equal(fs.existsSync(deps.stateFile), false);
      const target = preview.target;

      const original = "# User rules\n\nKeep this.\n";
      if (!harness.artifact) {
        fs.mkdirSync(path.dirname(target), { recursive: true });
        fs.writeFileSync(target, original, "utf-8");
      } else {
        const sibling = path.join(path.dirname(target), "other-extension.js");
        fs.mkdirSync(path.dirname(target), { recursive: true });
        fs.writeFileSync(sibling, "export const other = true;\n", "utf-8");
      }

      const installed = await adapter.install(base);
      assert.equal(installed.changed, true);
      assert.equal(installed.target, target);
      const safeContent = fs.readFileSync(target, "utf-8");
      assert.ok(safeContent.includes("<be_like_neon"));
      if (!harness.artifact) {
        assert.ok(safeContent.startsWith(`<be_like_neon mode="safe" v="1">`));
        assert.ok(safeContent.endsWith(original));
      } else {
        assert.ok(safeContent.startsWith(ARTIFACT_HEADER));
      }

      const statusSafe = await adapter.status(base);
      assert.equal(statusSafe.installed, true);
      assert.equal(statusSafe.mode, "safe");
      assert.equal(statusSafe.presetVersion, "1.0.0");
      assert.equal(statusSafe.modified, false);
      assert.equal(statusSafe.effective, true);
      assert.match(statusSafe.blockSha256 ?? "", /^[0-9a-f]{64}$/);
      assert.equal(statusSafe.priorityTier, adapter.priorityTier);
      assert.equal(statusSafe.priorityVerification, adapter.priorityVerification);
      assert.ok(adapter.priorityTier === "T0" || adapter.priorityTier === "T1");

      const stateBefore = fs.readFileSync(deps.stateFile, "utf-8");
      const again = await adapter.install(base);
      assert.equal(again.changed, false);
      assert.equal(fs.readFileSync(target, "utf-8"), safeContent);
      assert.equal(fs.readFileSync(deps.stateFile, "utf-8"), stateBefore);

      assert.throws(
        () => adapter.install({ ...base, mode: "experimental", acceptExperimentalRisk: false }),
        PresetError,
      );

      const switched = await adapter.switchMode({ ...base, mode: "experimental" });
      assert.equal(switched.changed, true);
      const experimentalStatus = await adapter.status(base);
      assert.equal(experimentalStatus.mode, "experimental");
      assert.equal(experimentalStatus.modified, false);
      assert.ok(fs.readFileSync(target, "utf-8").includes("experimental"));

      const switchedBack = await adapter.switchMode(base);
      assert.equal(switchedBack.changed, true);
      assert.equal(fs.readFileSync(target, "utf-8"), safeContent);
      const statusBack = await adapter.status(base);
      assert.equal(statusBack.mode, "safe");
      assert.equal(statusBack.blockSha256, statusSafe.blockSha256);

      const contentBeforeDryRun = fs.readFileSync(target, "utf-8");
      const stateBeforeDryRun = fs.readFileSync(deps.stateFile, "utf-8");
      await adapter.switchMode({ ...base, mode: "experimental", dryRun: true });
      await adapter.uninstall({ ...base, dryRun: true });
      assert.equal(fs.readFileSync(target, "utf-8"), contentBeforeDryRun);
      assert.equal(fs.readFileSync(deps.stateFile, "utf-8"), stateBeforeDryRun);

      const edited = contentBeforeDryRun.replace("explicit approval", "implicit approval");
      assert.notEqual(edited, contentBeforeDryRun);
      fs.writeFileSync(target, edited, "utf-8");
      assert.equal((await adapter.status(base)).modified, true);
      assert.throws(() => adapter.uninstall(base), /edited manually/);
      assert.throws(() => adapter.switchMode({ ...base, mode: "experimental" }), /edited manually/);

      const removed = await adapter.uninstall({ ...base, force: true });
      assert.equal(removed.changed, true);
      const afterRemoval = await adapter.status(base);
      assert.equal(afterRemoval.installed, false);
      if (!harness.artifact) {
        assert.equal(fs.readFileSync(target, "utf-8"), original);
      } else {
        assert.equal(fs.existsSync(target), false);
        assert.equal(
          fs.readFileSync(path.join(path.dirname(target), "other-extension.js"), "utf-8"),
          "export const other = true;\n",
        );
      }

      const uninstalledAgain = await adapter.uninstall(base);
      assert.equal(uninstalledAgain.changed, false);
      assert.equal(store.list().length, 0);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });
}
