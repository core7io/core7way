import { test } from "node:test";
import assert from "node:assert/strict";
import { brief, resolve, schema } from "../src/library.ts";
import sample from "../examples/library.json" with { type: "json" };
test("resolve by remote, inherit, exclude and rank", () => {
  const lib = schema.parse(sample);
  lib.profiles[1].exclude = ["loan-checks"];
  lib.profiles[0].always = ["build-capability"];
  const result = brief(
    resolve(lib, "git@github.com:Example/workshop.git"),
    "equipment",
  );
  assert.equal(result.notes.length, 2);
  assert.deepEqual(
    result.matches.map((x) => x.id),
    ["equipment-loans"],
  );
  assert.equal(result.defaults[0].id, "build-capability");
  assert.equal(resolve(lib, "other"), undefined);
});
test("reject broken references, duplicate IDs and cycles", () => {
  for (const patch of [
    { id: "team" },
    { parent: "missing" },
    { parent: "workshop" },
    { include: ["missing"] },
  ]) {
    const lib = structuredClone(sample);
    Object.assign(lib.profiles[1], patch);
    assert.equal(schema.safeParse(lib).success, false);
  }
});

test("a child can demote a default but cannot recover a hidden item with onDemand", () => {
  const lib = schema.parse(sample);
  lib.profiles[0].always = ["loan-checks", "equipment-loans"];
  lib.profiles[0].exclude = ["loan-checks"];
  const raw = JSON.parse(JSON.stringify(lib));
  assert.ok(!("onDemand" in raw.profiles[0]));
  assert.ok(resolve(raw, "workshop").always.has("equipment-loans"));
  lib.profiles[1].onDemand = ["loan-checks", "equipment-loans"];
  lib.profiles.push({
    id: "bench",
    parent: "workshop",
    always: ["equipment-loans"],
  });
  const parsed = schema.parse(lib);
  const child = resolve(parsed, "workshop");
  assert.deepEqual([...child.always], []);
  assert.ok(child.items.some((i) => i.id === "equipment-loans"));
  assert.ok(!child.items.some((i) => i.id === "loan-checks"));
  assert.deepEqual([...resolve(parsed, "bench").always], ["equipment-loans"]);
  assert.deepEqual([...resolve(parsed, "team").always], ["equipment-loans"]);
  lib.profiles[1].always = ["loan-checks"];
  assert.throws(() => schema.parse(lib), /either always or on demand/);
  lib.profiles[1].onDemand = ["missing"];
  assert.throws(() => schema.parse(lib), /Unknown item/);
  lib.profiles[1].onDemand = [];
  assert.ok(!JSON.stringify(schema.parse(lib)).includes('"onDemand"'));
});

test("specific metadata and IDs beat generic overlap without scoring bodies or JSON keys", () => {
  const lib = schema.parse(sample);
  for (const [id, title, summary] of [
    ["controls.ui_v2", "UI design", "Keyboard support and typography"],
    ["releases", "Release checks", "CI and PR budget"],
    ["markers", "Reference marks", "東京 配色"],
    ["copy", "UI design", "Keyboard input"],
    ["themes", "UI controls", "Typography"],
    ["ux", "UI tests", "Controls"],
  ]) {
    lib.items.push({
      id,
      title,
      kind: "reference",
      summary,
      body: "An unrelated spelling fix.",
    });
    lib.profiles[1].include.push(id);
  }
  const answers = (task) =>
    brief(resolve(lib, "workshop"), task).matches.map((i) => i.id);
  for (const query of [
    "Fix a typo",
    "the and of to",
    "update an id",
    "an unrelated spelling fix",
    "summary",
    "kind",
    "referenceable",
    "esign",
  ])
    assert.deepEqual(answers(query), [], query);
  assert.deepEqual(answers("CI"), ["releases"]);
  assert.deepEqual(answers("PR"), ["releases"]);
  assert.deepEqual(answers("東京"), ["markers"]);
  assert.equal(answers("Please read controls.ui_v2.")[0], "controls.ui_v2");
  assert.equal(answers("borrower")[0], "equipment-loans");
  const top = answers("UI");
  assert.equal(top.length, 3);
  lib.items.reverse();
  assert.deepEqual(answers("UI"), top);
  assert.ok(answers("").length > 3);
  for (const row of brief(resolve(lib, "workshop"), "UI").matches)
    assert.deepEqual(Object.keys(row).sort(), [
      "id",
      "kind",
      "summary",
      "title",
    ]);
});
