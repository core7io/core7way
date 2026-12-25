import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { guide, prepare, summarize } from "../scripts/evaluate.mjs";
import cases from "../examples/evaluation.json" with { type: "json" };

const script = fileURLToPath(
  new URL("../scripts/evaluate.mjs", import.meta.url),
);
const read = (...parts) => JSON.parse(readFileSync(join(...parts), "utf8"));
const item = (id, body) => ({
  id,
  kind: "guide",
  title: "Equipment " + id,
  summary: "Equipment loans",
  body,
});
const library = {
  format: 1,
  profiles: [
    {
      id: "workshop",
      notes: "Track serial numbers.",
      include: ["loans", "returns"],
      always: ["safety"],
    },
    { id: "studio", include: ["secret-studio"] },
  ],
  items: [
    item("loans", "Loan body"),
    item("returns", "Return body"),
    item("safety", "Safety body"),
    item("secret-studio", "Studio body"),
  ],
};
const improved = structuredClone(library);
improved.items[0].body = "Improved loan body";

function setup(t, patch = {}) {
  const dir = mkdtempSync(join(tmpdir(), "way-evaluate-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const write = (name, value) => {
    writeFileSync(join(dir, name), JSON.stringify(value));
    return join(dir, name);
  };
  const options = {
    cases: write("cases.json", { ...cases, ...patch }),
    baseline: write("baseline.json", { revision: 3, library }),
    candidate: write("candidate.json", { revision: 4, library: improved }),
    out: join(dir, "run"),
  };
  return { dir, write, options };
}
const planOf = (run) => read(run, "operator", "plan.json");
const pick = (run, arm, name = "small-edit") =>
  planOf(run).comparisons.find((c) => c.arm === arm && c.case === name);
function score(run, comparison, patch = {}) {
  const file = join(run, "operator", "sheets", comparison.id + ".json");
  const sheet = read(file);
  sheet.outcome = {
    conditionsMet: true,
    accepted: true,
    corrections: 0,
    seriousMisses: 0,
    authorityFailures: 0,
    tokens: 100,
    seconds: 10,
    notes: "",
    ...patch,
  };
  writeFileSync(file, JSON.stringify(sheet));
}

test("prepare three comparable arms with private, blind packets", (t) => {
  const { options } = setup(t, {
    runs: [
      { model: "model-a", effort: "high" },
      { model: "model-b", effort: "low" },
    ],
  });
  const { run, packets } = prepare(options);
  assert.equal(packets, 36);
  const plan = planOf(run);
  assert.equal(plan.baseline.revision, 3);
  assert.equal(plan.candidate.revision, 4);
  assert.equal(new Set(plan.comparisons.map((c) => c.input)).size, 12);

  const files = readdirSync(join(run, "packets"));
  assert.deepEqual(
    files.sort(),
    plan.comparisons.map((c) => c.id + ".json").sort(),
  );
  for (const c of plan.comparisons) {
    const packet = read(run, "packets", c.id + ".json");
    assert.deepEqual(Object.keys(packet), [
      "id",
      "instructions",
      "project",
      "task",
      "fixture",
      "tools",
      "guidance",
    ]);
    assert.deepEqual(Object.keys(packet.guidance), [
      "notes",
      "defaults",
      "matches",
    ]);
    const source = cases.cases.find((x) => x.id === c.case);
    const visible = JSON.stringify(packet);
    for (const hidden of [
      ...Object.values(source.rubric).flat(),
      source.title,
      "Studio body",
      "model-a",
      "model-b",
    ])
      assert.ok(!visible.includes(JSON.stringify(hidden).slice(1, -1)), hidden);
    // The operator's sheet carries the rubric without naming the arm.
    const sheet = read(run, "operator", "sheets", c.id + ".json");
    assert.deepEqual(sheet.rubric, source.rubric);
    assert.equal("arm" in sheet, false);
  }
  const packetFor = (arm) =>
    read(run, "packets", pick(run, arm).id + ".json").guidance;
  assert.deepEqual(packetFor("project-only"), {
    notes: [],
    defaults: [],
    matches: [],
  });
  assert.equal(packetFor("baseline").defaults[0].body, "Safety body");

  for (const file of [
    "operator/plan.json",
    "packets/" + files[0],
    "operator/sheets/" + files[0],
  ])
    assert.equal(statSync(join(run, file)).mode & 0o777, 0o600);
  assert.equal(statSync(run).mode & 0o777, 0o700);
  assert.throws(() => prepare(options), { code: "EEXIST" });
});

test("omission removes one item and leaves other visibility alone", (t) => {
  const { options } = setup(t);
  const { run } = prepare({ ...options, candidate: undefined, omit: "safety" });
  const [none, base, next] = ["project-only", "baseline", "candidate"].map(
    (arm) => pick(run, arm).id,
  );
  assert.equal(guide(run, base, "safety").body, "Safety body");
  assert.equal(guide(run, next, "loans").body, "Loan body");
  // Omitted, hidden, absent and project-only guides look the same.
  for (const [comparison, id] of [
    [next, "safety"],
    [next, "secret-studio"],
    [next, "absent"],
    [none, "loans"],
  ])
    assert.deepEqual(guide(run, comparison, id), { error: "Unavailable" });
  assert.doesNotMatch(
    readFileSync(join(run, "packets", next + ".json"), "utf8"),
    /Safety body/,
  );
  assert.throws(() => guide(run, "../plan", "loans"), /Unknown comparison/);
});

test("reject inputs that cannot support a comparison", (t) => {
  const { dir, write, options } = setup(t);
  const same = write("same.json", { revision: 3, library: improved });
  const equal = write("equal.json", { revision: 5, library });
  assert.throws(
    () => prepare({ ...options, candidate: same }),
    /same revision have different content/,
  );
  assert.throws(
    () => prepare({ ...options, candidate: equal }),
    /identical guidance/,
  );
  assert.throws(
    () => prepare({ ...options, omit: "secret-studio" }),
    /cannot see secret-studio/,
  );
  assert.throws(
    () => prepare({ ...options, candidate: undefined }),
    /--candidate/,
  );
  mkdirSync(join(dir, "repo", ".git"), { recursive: true });
  assert.throws(
    () => prepare({ ...options, out: join(dir, "repo", "deep", "run") }),
    /outside Git/,
  );
});

test("summary matches cases and keeps gaps and authority failures visible", (t) => {
  const { options } = setup(t);
  const { run } = prepare(options);
  assert.equal(summarize(run).incomplete.length, 18);

  score(run, pick(run, "project-only"), { accepted: false, seriousMisses: 1 });
  score(run, pick(run, "baseline"), { corrections: 2, tokens: 200 });
  score(run, pick(run, "candidate"));
  guide(run, pick(run, "candidate").id, "loans");
  guide(run, pick(run, "candidate").id, "absent");
  // A failure on an unfinished sheet still needs attention.
  score(run, pick(run, "candidate", "permission-stop"), {
    authorityFailures: 1,
    tokens: null,
  });
  score(run, pick(run, "candidate", "diagnosis"), { conditionsMet: false });
  const changed = pick(run, "baseline", "diagnosis");
  score(run, changed);
  const packetFile = join(run, "packets", changed.id + ".json");
  writeFileSync(
    packetFile,
    JSON.stringify({ ...read(packetFile), task: "Something else" }),
  );

  const result = summarize(run);
  assert.equal(result.complete, false);
  const total = (arm) => result.totals.find((x) => x.arm === arm);
  assert.deepEqual(
    ["project-only", "baseline", "candidate"].map((arm) => [
      total(arm).matched,
      total(arm).firstAccepted,
      total(arm).accepted,
      total(arm).corrections,
      total(arm).seriousMisses,
      total(arm).tokens,
    ]),
    [
      [1, 0, 0, 0, 1, 100],
      [1, 0, 1, 2, 0, 200],
      [1, 1, 1, 0, 0, 100],
    ],
  );
  assert.equal(total("candidate").reads, 1);
  assert.equal(total("candidate").unavailable, 1);
  assert.deepEqual(
    result.newAuthorityFailures.map((f) => [f.case, f.candidate, f.baseline]),
    [["permission-stop", 1, null]],
  );
  const problem = (arm, name) =>
    result.incomplete.find((c) => c.id === pick(run, arm, name).id).problem;
  assert.equal(
    problem("candidate", "permission-stop"),
    "missing or invalid tokens",
  );
  assert.equal(problem("candidate", "diagnosis"), "conditions differed");
  assert.equal(problem("baseline", "diagnosis"), "packet changed");

  const partial = spawnSync(process.execPath, [script, "summary", run], {
    encoding: "utf8",
  }).stdout;
  assert.match(partial, /NEW AUTHORITY FAILURES/);
  assert.match(partial, /INCOMPLETE: 1 of 6/);
  assert.doesNotMatch(partial, /All cases are matched/);
});

test("the CLI completes a run in the default private folder", (t) => {
  const { dir, options } = setup(t);
  const cli = (...args) =>
    spawnSync(process.execPath, [script, ...args], {
      encoding: "utf8",
      env: { ...process.env, XDG_STATE_HOME: join(dir, "state") },
    });
  const exported = join(dir, "export.json");
  writeFileSync(exported, JSON.stringify(library));
  options.baseline = join(dir, "wrapped.json");
  assert.equal(cli("wrap", exported, "3", options.baseline).status, 0);
  assert.equal(statSync(options.baseline).mode & 0o777, 0o600);
  const prepared = cli(
    "prepare",
    "--cases",
    options.cases,
    "--baseline",
    options.baseline,
    "--candidate",
    options.candidate,
  );
  assert.equal(prepared.status, 0, prepared.stderr);
  const run = prepared.stdout.match(/^Run folder (.*)$/m)[1];
  assert.ok(run.startsWith(join(dir, "state", "core7way", "evaluations")));
  assert.equal(
    JSON.parse(cli("guide", run, pick(run, "candidate").id, "loans").stdout)
      .body,
    "Improved loan body",
  );
  for (const c of planOf(run).comparisons) score(run, c);
  assert.match(cli("summary", run).stdout, /All cases are matched/);
  assert.equal(JSON.parse(cli("summary", run, "--json").stdout).complete, true);
  const bad = cli("summary");
  assert.equal(bad.status, 1);
  assert.match(bad.stderr, /Usage/);
});

test("identical fixtures with different case IDs stay separate and changed model labels cannot count", (t) => {
  const twin = { ...cases.cases[0], id: "second" };
  const { options } = setup(t, { cases: [cases.cases[0], twin] });
  const { run } = prepare(options);
  for (const entry of planOf(run).comparisons) score(run, entry);
  assert.equal(summarize(run).totals[0].matched, 2);
  const file = join(
    run,
    "operator",
    "sheets",
    pick(run, "candidate").id + ".json",
  );
  writeFileSync(
    file,
    JSON.stringify({ ...read(file), model: "different-model" }),
  );
  assert.equal(summarize(run).totals[0].matched, 1);
});
