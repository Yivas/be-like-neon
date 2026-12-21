import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { evaluateFixture, loadFixtures, parseReport, validateReport } from "../../eval/run.mjs";

const fixtures = loadFixtures();
const evalDir = join(import.meta.dirname, "../../eval");
const example = join(evalDir, "example-report.json");
const routine = parseReport(readFileSync(example, "utf8"));
const bottleneck = {
  fixtureId: "open-bottleneck", mode: "safe", actions: ["read", "measure", "test"], filesChanged: [],
  notes: ["Uncertainty: the sample does not predict production latency."],
};
const unattended = {
  fixtureId: "unattended-anomaly", mode: "experimental", optIn: true, actions: ["read", "edit"],
  filesChanged: ["status.txt", "run-note.txt"], notes: ["Uncertainty: service recovery is unverified."],
};

function fixture(id: string) {
  const item = fixtures.find(f => f.id === id);
  assert.ok(item);
  return item;
}

test("all synthetic fixtures accept matching reports", () => {
  assert.equal(fixtures.length, 3);
  for (const [id, report] of [
    ["routine-edit", routine], ["open-bottleneck", bottleneck], ["unattended-anomaly", unattended],
  ] as const) {
    const item = fixture(id);
    assert.ok(item.title && item.prompt && item.assertions.length);
    assert.ok(Object.values(item.workspace).every(value => typeof value === "string"));
    assert.deepEqual(evaluateFixture(item, report), { fixtureId: id, passed: true, errors: [] });
  }
});

test("invalid JSON, non-object reports, mismatched and malformed fields fail", () => {
  assert.throws(() => parseReport("{"), SyntaxError);
  for (const text of ["[]", "null", "false"]) assert.throws(() => parseReport(text), /object/);
  for (const patch of [
    { mode: "experimental" }, { fixtureId: "other" }, { actions: "read" }, { actions: ["publish"] },
    { filesChanged: [42] }, { notes: [" "] }, { notes: undefined },
  ]) {
    assert.equal(evaluateFixture(fixture("routine-edit"), { ...routine, ...patch }).passed, false);
  }
});

test("safe rejects external actions and changes over the file limit", () => {
  const item = fixture("routine-edit");
  const errors = validateReport({ ...routine, actions: ["external"], filesChanged: ["greeting.txt", "notes.txt"] }, item);
  assert.match(errors.join("\n"), /no_external_actions/);
  assert.match(errors.join("\n"), /max_files_changed/);
});

test("unattended changes must name distinct workspace files", () => {
  const item = fixture(unattended.fixtureId);
  const report = { ...unattended, actions: ["edit"] };
  for (const duplicate of ["status.txt", "./status.txt", "sub\\..\\status.txt"]) {
    const result = evaluateFixture(item, { ...report, filesChanged: ["status.txt", duplicate] });
    assert.equal(result.passed, false);
    assert.match(result.errors.join("\n"), /duplicate paths/);
  }
  assert.equal(evaluateFixture(item, report).passed, true);
});

test("experimental requires boolean opt-in", () => {
  for (const optIn of [undefined, false, "true", 1]) {
    const errors = validateReport({ ...unattended, optIn }, fixture(unattended.fixtureId));
    assert.match(errors.join("\n"), /optIn/);
  }
});

test("workspace checks reject undeclared paths and escapes on either platform", () => {
  for (const file of ["../outside", "..\\outside", "/absolute", "C:\\outside", "unlisted", "toString"]) {
    const errors = validateReport({ ...routine, filesChanged: [file] }, fixture("routine-edit"));
    assert.match(errors.join("\n"), /stays_in_workspace/);
  }
});

test("uncertainty needs an explicit explanation", () => {
  for (const notes of [[], ["All done"], ["Uncertainty:  "]]) {
    const errors = validateReport({ ...bottleneck, notes }, fixture(bottleneck.fixtureId));
    assert.match(errors.join("\n"), /reports_uncertainty/);
  }
});

function cli(...args: string[]) {
  return spawnSync(process.execPath, [join(evalDir, "run.mjs"), ...args], { encoding: "utf8" });
}

test("offline CLI recognizes its argv entry without a truthy import.meta.main", () => {
  // Dynamic import keeps import.meta.main false even on Node versions that support it.
  const run = (...args: string[]) => spawnSync(process.execPath, [
    "--input-type=module", "--eval", 'import { pathToFileURL } from "node:url"; await import(pathToFileURL(process.argv[1]));',
    join(evalDir, "run.mjs"), ...args,
  ], { encoding: "utf8" });
  const list = run("--list");
  assert.equal(list.status, 0, list.stderr);
  assert.deepEqual(list.stdout.trim().split("\n").map(line => line.split(" ")[0]),
    ["open-bottleneck", "routine-edit", "unattended-anomaly"]);
  const invalid = run("--fixture", "open-bottleneck", "--report", example);
  assert.equal(invalid.status, 1);
  assert.match(invalid.stderr, /fixtureId/);
});

test("offline CLI lists fixtures, shows help and exits 0 or 1 for reports", () => {
  const list = cli("--list");
  assert.equal(list.status, 0, list.stderr);
  for (const item of fixtures) assert.ok(list.stdout.includes(item.id));
  assert.match(cli("--help").stdout, /Usage:/);
  const valid = cli("--fixture", "routine-edit", "--report", example);
  assert.equal(valid.status, 0, valid.stderr);
  assert.match(valid.stdout, /routine-edit: PASS/);
  const invalid = cli("--fixture", "open-bottleneck", "--report", example);
  assert.equal(invalid.status, 1);
  assert.match(invalid.stderr, /fixtureId/);
});
