import { test } from "node:test";
import assert from "node:assert/strict";
import sample from "../examples/library.json" with { type: "json" };
import { resolve, brief, schema } from "../src/library.ts";
import { preview } from "../src/preview.ts";

test("owner preview matches the actual project and traces inherited changes", () => {
  const original = schema.parse(sample);
  original.profiles[0].always = ["equipment-loans"];
  const draft = structuredClone(original);
  draft.profiles[0].notes = "Revised parent.";
  draft.profiles[1].repo = "studio/workshop";
  draft.profiles[1].onDemand = ["equipment-loans"];
  draft.profiles[1].exclude = ["loan-checks"];
  draft.items[1].body = "Look at [[loan-checks]].";
  const answer = preview(original, draft, "workshop", "equipment");
  for (const [side, lib] of [
    [answer.before, original],
    [answer.after, draft],
  ]) {
    const view = brief(resolve(lib, "workshop"), "equipment");
    assert.deepEqual(side.notes, view.notes);
    assert.deepEqual(
      side.matches.map((m) => m.id),
      view.matches.map((m) => m.id),
    );
    assert.deepEqual(
      side.defaults.map((m) => m.id),
      view.defaults.map((m) => m.id),
    );
  }
  assert.equal(answer.before.defaults[0].source, "team");
  assert.equal(answer.after.matches[0].source, "workshop");
  assert.equal(answer.after.matches[0].words, 3);
  assert.match(answer.after.matches[0].reason, /equipment/);
  assert.equal(answer.after.defaultWords, 0);
  assert.equal(answer.after.noteWords, 8);
  assert.equal(answer.affected.length, 2);
  assert.deepEqual(answer.affected[1], {
    id: "workshop",
    state: "changed",
    gained: 0,
    lost: 1,
    loaded: 0,
    demoted: 1,
    changed: 1,
    notes: true,
    repo: true,
  });
  assert.match(answer.issues[0].message, /loan-checks unavailable in workshop/);
  assert.deepEqual(preview(original, original, "team", "").affected, []);
});

test("first use, staged removals and advisory maintenance never mutate the library", () => {
  const empty = { format: 1, profiles: [], items: [] },
    draft = schema.parse(sample);
  draft.items[1].body = "[[missing]]\n\nReview by 2020-05-10";
  draft.items.push({ ...draft.items[1], id: "orphan" });
  const pristine = structuredClone(draft);
  const first = preview(empty, draft, "workshop", "typo", "2020-05-10");
  assert.equal(first.before, null);
  assert.equal(first.after.matches.length, 0);
  assert.equal(first.affected[0].state, "added");
  assert.equal(first.affected[0].gained, 3);
  for (const issue of [
    /unavailable/,
    /Review due/,
    /Same title/,
    /No profile/,
    /Text also appears/,
  ])
    assert.ok(
      first.issues.some((x) => issue.test(x.message)),
      issue.toString(),
    );
  assert.deepEqual(draft, pristine);
  const removed = preview(draft, empty, "team", "typo");
  assert.equal(removed.after, null);
  assert.equal(removed.affected[0].lost, 3);
  assert.deepEqual(preview(empty, empty, undefined, "").affected, []);
  const bare = schema.parse({ ...empty, profiles: [{ id: "bare" }] });
  assert.equal(preview(empty, bare, "bare", "").affected[0].notes, false);
  assert.equal(preview(bare, empty, "bare", "").affected[0].notes, false);
});
