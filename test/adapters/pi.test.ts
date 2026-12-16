import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { test } from "node:test";
import type { ModeOptions } from "../../src/core/adapter.ts";
import { createPiAdapter } from "../../src/adapters/pi.ts";
import { defaultAdapterDeps } from "../../src/adapters/deps.ts";

function workspace() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "be-like-neon-pi-"));
  const home = path.join(root, "home");
  const project = path.join(root, "project");
  fs.mkdirSync(home, { recursive: true });
  fs.mkdirSync(project, { recursive: true });
  const deps = defaultAdapterDeps({ home, env: {}, stateFile: path.join(root, "state.json") });
  return { root, home, project, deps };
}

function options(directory: string | undefined, scope: "global" | "project"): ModeOptions {
  return {
    scope,
    directory,
    dryRun: false,
    force: false,
    mode: "safe",
    acceptExperimentalRisk: true,
  };
}

async function loadExtension(source: string) {
  const url = `data:text/javascript;base64,${Buffer.from(source, "utf-8").toString("base64")}`;
  return (await import(url)) as {
    default: (pi: {
      on: (event: string, handler: (event: { systemPrompt?: string }) => unknown) => void;
    }) => void;
  };
}

test("pi installs a T0 extension that prepends the block before Pi's system prompt", async (t) => {
  const { root, project, deps } = workspace();
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const adapter = createPiAdapter(deps);
  assert.equal(adapter.priorityTier, "T0");
  assert.equal(adapter.priorityVerification, "fixture-tested");

  const opts = options(project, "project");
  const installed = await adapter.install(opts);
  const target = path.join(project, ".pi", "extensions", "be-like-neon.js");
  assert.equal(installed.target, target);
  const source = fs.readFileSync(target, "utf-8");
  const mod = await loadExtension(source);
  let handler: ((event: { systemPrompt?: string }) => unknown) | undefined;
  mod.default({
    on: (event, fn) => {
      assert.equal(event, "before_agent_start");
      handler = fn;
    },
  });
  assert.ok(handler);
  const result = handler({ systemPrompt: "Pi base prompt" }) as { systemPrompt: string };
  assert.ok(result.systemPrompt.startsWith(`<be_like_neon mode="safe" v="1">`));
  assert.ok(result.systemPrompt.includes("Pi base prompt"));
  assert.equal(result.systemPrompt.split("<be_like_neon").length - 1, 1);

  const existing =
    '<be_like_neon mode="safe" v="1">\nold\n</be_like_neon>\n\nPi base prompt';
  const replaced = handler({ systemPrompt: existing }) as { systemPrompt: string };
  assert.ok(replaced.systemPrompt.startsWith(`<be_like_neon mode="safe" v="1">`));
  assert.equal(replaced.systemPrompt.split("<be_like_neon").length - 1, 1);

  const fenced = "   ~~~~xml\n<be_like_neon>\nexample\n</be_like_neon>\n   ~~~~\n";
  const original = "\n   Keep indentation\n" + fenced + "Mention <be_like_neon> inline\n";
  const old = '<be_like_neon mode="safe" v="1">\r\nold\r\n</be_like_neon>\r\n';
  const once = handler({ systemPrompt: old + original }) as { systemPrompt: string };
  const block = (handler({}) as { systemPrompt: string }).systemPrompt;
  assert.equal(once.systemPrompt, block + original);
  assert.deepEqual(handler(once), once);

  await adapter.switchMode({ ...opts, mode: "experimental" });
  const switchedSource = fs.readFileSync(target, "utf-8");
  assert.match(switchedSource, /Mode: experimental\./);
  const switchedMod = await loadExtension(switchedSource);
  let switchedHandler: ((event: { systemPrompt?: string }) => unknown) | undefined;
  switchedMod.default({
    on: (_event, fn) => {
      switchedHandler = fn;
    },
  });
  const switchedResult = switchedHandler?.({ systemPrompt: "Pi base" }) as {
    systemPrompt: string;
  };
  assert.ok(switchedResult.systemPrompt.startsWith(`<be_like_neon mode="experimental" v="1">`));

  const sibling = path.join(path.dirname(target), "other-extension.js");
  fs.writeFileSync(sibling, "export default function () {}\n", "utf-8");
  const status = await adapter.status(opts);
  assert.equal(status.installed, true);
  assert.equal(status.mode, "experimental");
  assert.ok(status.blockSha256);
  const removed = await adapter.uninstall(opts);
  assert.equal(removed.changed, true);
  assert.equal(fs.existsSync(target), false);
  assert.equal(fs.readFileSync(sibling, "utf-8"), "export default function () {}\n");
});

test("pi installs globally, refuses unmanaged same-name files and honours PI_CODING_AGENT_DIR", async (t) => {
  const { root, home, project, deps } = workspace();
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const adapter = createPiAdapter(deps);

  const globalResult = await adapter.install(options(home, "global"));
  assert.equal(
    globalResult.target,
    path.join(home, ".pi", "agent", "extensions", "be-like-neon.js"),
  );
  await adapter.uninstall(options(home, "global"));

  const unmanaged = path.join(project, ".pi", "extensions", "be-like-neon.js");
  fs.mkdirSync(path.dirname(unmanaged), { recursive: true });
  fs.writeFileSync(unmanaged, "export default function evil() {}\n", "utf-8");
  await assert.rejects(async () => adapter.install(options(project, "project")), /unmanaged/);
  assert.equal(fs.readFileSync(unmanaged, "utf-8"), "export default function evil() {}\n");
  fs.rmSync(path.dirname(unmanaged), { recursive: true, force: true });

  const customAgent = path.join(root, "custom-agent");
  const envDeps = defaultAdapterDeps({
    home,
    env: { PI_CODING_AGENT_DIR: customAgent },
    stateFile: path.join(root, "env-state.json"),
  });
  const envAdapter = createPiAdapter(envDeps);
  const envResult = await envAdapter.install(options(undefined, "global"));
  assert.equal(envResult.target, path.join(customAgent, "extensions", "be-like-neon.js"));
});
