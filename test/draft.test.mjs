import { test } from "node:test";
import assert from "node:assert/strict";
import sample from "../examples/library.json" with { type: "json" };
import { schema } from "../src/library.ts";
import {
  changes,
  replace,
  reconcile,
  setDelivery,
  removeItem,
} from "../public/draft.js";

test("conflict resolution preserves the original and unrelated concurrent work", () => {
  const base = schema.parse(sample),
    mine = structuredClone(base),
    other = structuredClone(base);
  mine.items[0].body = "My draft";
  mine.profiles[0].notes = "Updated at the desk";
  other.items[0].body = "Published elsewhere";
  other.items[1].body = "Also new";
  const { combined, conflicts } = reconcile(base, mine, other);
  assert.equal(conflicts.length, 1);
  assert.equal(conflicts[0].latest.body, "Published elsewhere");
  assert.equal(combined.profiles[0].notes, mine.profiles[0].notes);
  assert.equal(combined.items[1].body, "Also new");
  replace(combined, "items", conflicts[0].id, conflicts[0].to);
  assert.equal(combined.items[0].body, "My draft");
  assert.equal(other.items[0].body, "Published elsewhere");
  assert.equal(changes(other, combined).length, 2);
  assert.deepEqual(reconcile(base, mine, mine).conflicts, []);
});

test("selective restore and delete preserve later changes and clear references", () => {
  const base = schema.parse(sample),
    draft = structuredClone(base);
  const item = draft.items[1];
  setDelivery(draft.profiles[1], item.id, "onDemand");
  removeItem(draft, item.id);
  assert.doesNotThrow(() => schema.parse(draft));
  assert.equal(draft.profiles[1].onDemand, undefined);
  replace(draft, "items", item.id, item);
  assert.deepEqual(
    changes(base, draft).map((c) => c.group),
    ["profiles"],
  );
  const other = structuredClone(base);
  other.items[1].title = "Altered by another editor";
  removeItem(draft, item.id);
  assert.equal(reconcile(base, draft, other).conflicts[0].to, undefined);
  assert.equal(reconcile(base, other, draft).conflicts[0].latest, undefined);
});

test("different fields of the same record survive either conflict choice", () => {
  const base = schema.parse(sample),
    mine = structuredClone(base),
    other = structuredClone(base);
  mine.items[1].body = "New body";
  other.items[1].summary = "Their summary";
  assert.equal(reconcile(base, mine, other).conflicts.length, 0);
  mine.items[1].title = "My title";
  other.items[1].title = "Updated title";
  const { conflicts } = reconcile(base, mine, other);
  assert.deepEqual(conflicts[0].fields, ["title"]);
  for (const version of [conflicts[0].latest, conflicts[0].to]) {
    assert.equal(version.body, "New body");
    assert.equal(version.summary, "Their summary");
  }
});

test("changing delivery retains direct grants and creates no new access", () => {
  const lib = schema.parse(sample);
  const p = lib.profiles[1];
  setDelivery(p, "loan-checks", "always");
  setDelivery(p, "loan-checks", "onDemand");
  assert.deepEqual(p.include, ["loan-checks"]);
  assert.deepEqual(p.onDemand, ["loan-checks"]);
  assert.deepEqual(p.always, []);
  setDelivery(p, "build-capability", "onDemand");
  assert.ok(!p.include.includes("build-capability"));
});

test("concurrent delivery decisions conflict per item across all four lists", () => {
  const x = "equipment-loans",
    y = "loan-checks";
  for (const [myChoice, theirChoice] of [
    ["", "always"],
    ["always", ""],
    ["always", "onDemand"],
    ["exclude", "onDemand"],
    ["exclude", "always"],
  ]) {
    const base = schema.parse(sample),
      mine = structuredClone(base),
      other = structuredClone(base);
    setDelivery(mine.profiles[0], x, myChoice);
    setDelivery(other.profiles[0], x, theirChoice);
    setDelivery(other.profiles[0], y, "always");
    mine.profiles[0].notes = "Local notes";
    const { combined, conflicts } = reconcile(base, mine, other);
    assert.equal(conflicts.length, 1);
    const expectedMine = structuredClone(base.profiles[0]);
    expectedMine.notes = "Local notes";
    setDelivery(expectedMine, y, "always");
    setDelivery(expectedMine, x, myChoice);
    assert.deepEqual(conflicts[0].to, expectedMine);
    assert.deepEqual(combined.profiles[0], {
      ...other.profiles[0],
      notes: "Local notes",
    });
    assert.deepEqual(conflicts[0].latest, combined.profiles[0]);
    schema.parse(combined);
    replace(combined, "profiles", "team", conflicts[0].to);
    schema.parse(combined);
  }
});

test("unrelated deliveries merge even when the two edits touch the same list", () => {
  const base = schema.parse(sample);
  const x = "equipment-loans",
    y = "loan-checks";
  setDelivery(base.profiles[0], x, "always");
  const mine = structuredClone(base),
    other = structuredClone(base);
  setDelivery(mine.profiles[0], x, "onDemand");
  setDelivery(other.profiles[0], y, "always");
  const { combined, conflicts } = reconcile(base, mine, other);
  assert.deepEqual(conflicts, []);
  assert.deepEqual(combined.profiles[0].always, [y]);
  assert.deepEqual(combined.profiles[0].onDemand, [x]);
  assert.ok(combined.profiles[0].include.includes(x));
  schema.parse(combined);
});
