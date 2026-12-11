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
