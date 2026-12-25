import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { getPlatformProxy } from "wrangler";
import { access } from "../src/access.ts";
import { questionsFor, submission, submit } from "../src/feedback.ts";
import { brief, resolve, schema } from "../src/library.ts";
import { ask, decide, withdraw } from "../src/review.ts";
import { report } from "../src/report.ts";
import sample from "../examples/library.json" with { type: "json" };

const projects = ["workshop", "studio"];
const item = "equipment-loans";
const note = {
  item,
  revision: 1,
  kind: "friction",
  lesson: "Clarify when the return date should change.",
  evidence: "The reported date changed when the clock crossed midnight.",
};
const request = {
  project: "studio",
  item,
  revision: 1,
  prompt: "Was the new date check useful?",
};
const page = (db, view = "open", offset = 0) =>
  report(db, projects, { view, offset });

async function fixture(t) {
  const { env, dispose } = await getPlatformProxy({
    persist: false,
    remoteBindings: false,
  });
  t.after(dispose);
  const db = env.DB;
  const ddl = readFileSync(new URL("../schema.sql", import.meta.url), "utf8");
  const statements = ddl
    .split(";")
    .filter((s) => s.trim())
    .map((s) => db.prepare(s));
  await db.batch(statements);
  const library = schema.parse(sample);
  library.profiles.push({
    ...library.profiles[1],
    id: "studio",
    repo: undefined,
    exclude: ["loan-checks"],
  });
  const publish = () =>
    db
      .prepare("INSERT INTO revisions(library) VALUES(?)")
      .bind(JSON.stringify(schema.parse(library)))
      .run();
  await publish();
  return { db, library, publish };
}

test("only unique, scoped contributor credentials can submit", () => {
  const mixed = access({
    READERS: JSON.stringify({ studio: "s".repeat(64), workshop: "" }),
    CONTRIBUTORS: JSON.stringify({ studio: "c".repeat(64), workshop: null }),
  });
  assert.deepEqual(
    mixed.readers.map(([id]) => id),
    ["studio"],
  );
  assert.deepEqual(
    mixed.contributors.map(([id]) => id),
    ["studio"],
  );
  const env = {
    OWNER_TOKEN: "o".repeat(64),
    READERS: JSON.stringify({ "*": "r".repeat(64) }),
  };
  for (const secret of [
    undefined,
    "bad json",
    "{}",
    JSON.stringify({ "*": "s".repeat(64) }),
    JSON.stringify({ a: "s".repeat(64), b: "s".repeat(64) }),
    JSON.stringify({ a: env.OWNER_TOKEN, b: "r".repeat(64) }),
  ]) {
    const grants = access({ ...env, CONTRIBUTORS: secret });
    assert.equal(grants.readers.length, 1);
    assert.deepEqual(grants.contributors, []);
  }
  const config = {
    ...env,
    CONTRIBUTORS: JSON.stringify({ workshop: "w".repeat(64) }),
  };
  assert.equal(access(config).contributors[0][0], "workshop");
  for (const READERS of ["not json", "null", "[]"]) {
    assert.deepEqual(access({ ...config, READERS }).contributors, []);
  }
});

test("feedback accepts a short observation, rejects private details and ambiguous answers", () => {
  assert.ok(submission.safeParse(note).success);
  const question = crypto.randomUUID();
  for (const patch of [
    { project: "studio" },
    { revision: 0 },
    { evidence: "" },
    { lesson: "x".repeat(401) },
    { lesson: "First line\nSecond line" },
    { evidence: "Look at /home/me/logs" },
    { lesson: "Contact me@example.org" },
    { evidence: "See https://example.org/notes" },
    { lesson: "Bearer extra text" },
    { evidence: "a".repeat(64) },
    { question, item: undefined },
    { question, kind: "gap" },
  ]) {
    assert.equal(submission.safeParse({ ...note, ...patch }).success, false);
  }
});

test("retry receipts survive publication, redaction and caps while recurrences remain distinct", async (t) => {
  const { db, publish } = await fixture(t);
  const send = (n) =>
    submit(db, "workshop", { ...note, evidence: note.evidence + " " + n });
  const replies = await Promise.all(
    Array.from({ length: 22 }, (_, i) => send(i)),
  );
  assert.equal(replies.filter((r) => r.id).length, 20);
  assert.equal(replies.filter((r) => r.status === 429).length, 2);
  const index = replies.findIndex((r) => r.id);
  const { id } = replies[index];
  const q = await ask(db, projects, { ...request, project: "workshop" });
  assert.ok((await submit(db, "workshop", { ...note, question: q.id })).id);
  assert.equal((await page(db)).more, true);
  assert.equal((await page(db, "open", 20)).entries.length, 1);
  assert.deepEqual(await decide(db, { id, version: 1, action: "redact" }), {
    ok: true,
  });
  await publish();
  assert.equal((await send(index)).id, id);
  const cleared = (await page(db, "closed")).entries[0];
  assert.equal(cleared.lesson, null);
  assert.equal(cleared.evidence, null);
  assert.equal(
    (await decide(db, { id, version: 2, action: "reopen" })).status,
    409,
  );
  assert.equal((await send(23)).status, 429);
  const late = await submit(db, "studio", note);
  const again = await submit(db, "studio", { ...note, revision: 2 });
  assert.notEqual(late.id, again.id);
  const actual = await db
    .prepare("SELECT revision,received_revision FROM feedback WHERE id=?")
    .bind(late.id)
    .first();
  assert.deepEqual(actual, { revision: 1, received_revision: 2 });
  assert.equal(
    (await submit(db, "studio", { ...note, revision: 999 })).status,
    404,
  );
});

test("triage proves a change and supports undo without replacing a linked outcome", async (t) => {
  const { db, library, publish } = await fixture(t);
  const { id } = await submit(db, "workshop", note);
  const link = (revision) =>
    decide(db, { action: "address", id, version: 1, item, revision });
  assert.equal((await link(1)).status, 400);
  await publish();
  assert.equal((await link(2)).status, 400);
  const original = library.items[1].body;
  library.items[1].body += "\nCheck the due date in local time.";
  await publish();
  library.items[1].body = original;
  await publish();
  assert.equal((await link(4)).status, 400);
  assert.ok((await link(3)).ok);
  const changed = (await page(db, "addressed")).entries[0];
  assert.equal(changed.current, false);
  assert.deepEqual(changed.targets, []);
  assert.equal(
    (await ask(db, projects, { ...request, source: id, revision: 4 })).status,
    409,
  );
  assert.ok((await decide(db, { action: "reopen", id, version: 2 })).ok);
  library.profiles[1].notes = "Use a 24 hour clock.";
  await publish();
  assert.ok(
    (await decide(db, { action: "address", revision: 5, id, version: 3 })).ok,
  );
  assert.equal(
    (await ask(db, projects, { ...request, source: id, revision: 5 })).status,
    409,
  );
  const { id: gap } = await submit(db, "workshop", {
    ...note,
    item: undefined,
    kind: "gap",
    revision: 5,
  });
  library.items.push({ ...library.items[1], id: "returns" });
  library.profiles[0].include.push("returns");
  await publish();
  assert.ok(
    (
      await decide(db, {
        action: "address",
        id: gap,
        version: 1,
        revision: 6,
        item: "returns",
      })
    ).ok,
  );
  const follow = { ...request, source: gap, item: "returns", revision: 6 };
  assert.equal(
    (await ask(db, projects, { ...follow, project: "workshop" })).status,
    409,
  );
  assert.equal((await ask(db, projects, { ...follow, item })).status, 409);
  const q = await ask(db, projects, follow);
  assert.ok(q.id);
  assert.equal(
    (await decide(db, { action: "reopen", id: gap, version: 2 })).status,
    409,
  );
  assert.ok((await withdraw(db, q.id)).ok);
  assert.ok((await decide(db, { action: "reopen", id: gap, version: 2 })).ok);
  assert.equal((await page(db, "questions")).entries[0].addressed_revision, 6);
});

test("questions bind to delivered text and target, even across unrelated revisions", async (t) => {
  const { db, library, publish } = await fixture(t);
  assert.equal((await ask(db, ["workshop"], request)).status, 400);
  assert.equal(
    (await ask(db, projects, { ...request, item: "loan-checks" })).status,
    400,
  );
  for (let i = 0; i < 3; i++)
    assert.ok(
      (
        await ask(db, projects, {
          ...request,
          prompt: request.prompt + " " + i,
        })
      ).id,
    );
  const delivered = (revision) =>
    questionsFor(db, "studio", revision, [library.items[1]]);
  assert.equal((await delivered(1)).length, 2);
  assert.deepEqual(await questionsFor(db, "studio", 1, [library.items[0]]), []);
  const { id: question } = (await delivered(1))[0];
  library.items[0].summary = "Another topic changed.";
  await publish();
  assert.equal((await delivered(2)).length, 2);
  assert.equal(
    (
      await submit(db, "studio", {
        ...note,
        question,
        item: "build-capability",
      })
    ).status,
    409,
  );
  const race = await Promise.all(
    ["worked", "friction"].map((kind) =>
      submit(db, "studio", { ...note, question, kind }),
    ),
  );
  assert.equal(race.filter((r) => r.id).length, 1);
  assert.equal(race.filter((r) => r.status === 409).length, 1);
  assert.equal((await withdraw(db, question)).status, 409);
  const stillOpen = (await delivered(2))[0];
  library.items[1].title = "New lending guidance";
  await publish();
  assert.equal((await delivered(3)).length, 0);
  for (const revision of [1, 3])
    assert.equal(
      (
        await submit(db, "studio", {
          ...note,
          revision,
          question: stillOpen.id,
        })
      ).status,
      409,
    );
  assert.equal((await page(db)).questions.unavailable, 2);
  assert.ok((await ask(db, projects, { ...request, revision: 3 })).id);
  assert.equal((await delivered(3)).length, 1);
  library.profiles[2].exclude.push(item);
  await publish();
  assert.equal((await page(db)).questions.unavailable, 3);
  assert.equal((await submit(db, "studio", note)).status, 404);
  assert.equal(
    (await ask(db, projects, { ...request, revision: 4 })).status,
    400,
  );
});

test("explicit follow-up answers count, expiration and withdrawal do not imply an outcome", async (t) => {
  const { db, library, publish } = await fixture(t);
  const first = await submit(db, "workshop", note);
  const other = await submit(db, "workshop", {
    ...note,
    lesson: "The overdue list should also show the day boundary.",
  });
  const recipients = ["studio", "shop", "lab", "office", "plant"];
  const enabled = ["workshop", ...recipients];
  library.profiles.push(
    ...recipients.slice(1).map((id) => ({ id, parent: "team" })),
  );
  library.items[1].summary += " Clarify the day boundary.";
  await publish();
  for (const { id } of [first, other]) {
    assert.ok(
      (
        await decide(db, {
          action: "address",
          id,
          version: 1,
          revision: 2,
          item,
        })
      ).ok,
    );
  }
  const askProject = (project, source) =>
    ask(db, enabled, {
      ...request,
      project,
      revision: 2,
      source,
      prompt: request.prompt + " " + (source === first.id ? "First" : "Second"),
    });
  const questions = await Promise.all(
    recipients.map((p) => askProject(p, first.id)),
  );
  assert.ok(questions.every((q) => q.id));
  assert.equal((await askProject("studio", other.id)).status, 409);
  for (const [index, kind] of [
    "worked",
    "friction",
    "inconclusive",
  ].entries()) {
    const reply = { ...note, kind, revision: 2, question: questions[index].id };
    assert.ok((await submit(db, recipients[index], reply)).id);
    assert.equal((await askProject(recipients[index], other.id)).status, 409);
  }
  const linked = await report(db, enabled, { view: "addressed", offset: 0 });
  for (const entry of linked.entries) {
    assert.deepEqual(entry.targets, []);
    assert.equal(entry.current, true);
    assert.equal(entry.addressed_hash, undefined);
  }
  await db
    .prepare("UPDATE questions SET expires=unixepoch() WHERE id=?")
    .bind(questions[3].id)
    .run();
  assert.equal(
    (
      await submit(db, recipients[3], {
        ...note,
        revision: 2,
        question: questions[3].id,
      })
    ).status,
    409,
  );
  assert.ok((await withdraw(db, questions[4].id)).ok);
  const result = await report(db, enabled, { view: "open", offset: 0 });
  assert.deepEqual(result.questions, {
    sent: 4,
    answered: 3,
    worked: 1,
    inconclusive: 1,
    friction: 1,
    follow_ups: 4,
    expired: 1,
    active: 0,
    unavailable: 0,
  });
  assert.equal(
    result.inflow.reduce((n, row) => n + row.reports, 0),
    2,
  );
  assert.equal(
    result.inflow.reduce((n, row) => n + row.replies, 0),
    3,
  );
  assert.deepEqual(
    result.entries.map((r) => r.kind),
    ["friction"],
  );
  const noted = await page(db, "noted");
  assert.equal(noted.entries.length, 2);
  assert.equal(
    (
      await decide(db, {
        id: noted.entries[0].id,
        version: 1,
        action: "reopen",
      })
    ).status,
    409,
  );
});

test("prior edits and newly visible old text cannot earn credit as a new shared improvement", async (t) => {
  const { db, library, publish } = await fixture(t);
  library.items[1].summary += " Test the date change.";
  await publish();
  const { id } = await submit(db, "studio", note);
  const address = { id, version: 1, action: "address" };
  assert.equal(
    (await decide(db, { ...address, item, revision: 2 })).status,
    400,
  );
  library.profiles[2].exclude = [];
  await publish();
  assert.equal(
    (await decide(db, { ...address, item: "loan-checks", revision: 3 })).status,
    400,
  );
  assert.ok((await decide(db, { ...address, revision: 3 })).ok);
});

test("a withdrawn request frees a slot and cannot be answered", async (t) => {
  const { db } = await fixture(t);
  const requests = await Promise.all(
    Array.from({ length: 11 }, (_, i) =>
      ask(db, projects, { ...request, prompt: request.prompt + " " + i }),
    ),
  );
  assert.equal(requests.filter((q) => q.status === 409).length, 1);
  const { id } = requests.find((q) => q.id);
  assert.ok((await withdraw(db, id)).ok);
  assert.equal(
    (await submit(db, "studio", { ...note, question: id })).status,
    409,
  );
  assert.ok((await ask(db, projects, request)).id);
  const result = await page(db, "questions");
  assert.equal(result.questions.active, 10);
  assert.equal(result.questions.sent, 10);
  assert.equal(result.entries.find((q) => q.id === id).prompt, "");
});

test("demoting a default changes the profile and moves a question to the full read", async (t) => {
  const { db, library, publish } = await fixture(t);
  library.profiles[0].always = [item];
  await publish();
  const { id } = await submit(db, "workshop", { ...note, revision: 2 });
  const q = await ask(db, projects, {
    ...request,
    project: "workshop",
    revision: 2,
  });
  const delivered = async (revision) => {
    const view = resolve(library, "workshop");
    const { defaults } = brief(view, "equipment");
    return questionsFor(db, "workshop", revision, defaults);
  };
  assert.equal((await delivered(2))[0].id, q.id);
  library.profiles[1].onDemand = [item];
  await publish();
  assert.deepEqual(await delivered(3), []);
  assert.ok(
    (await decide(db, { id, version: 1, action: "address", revision: 3 })).ok,
  );
  const full = resolve(library, "workshop").items.filter((i) => i.id === item);
  assert.equal((await questionsFor(db, "workshop", 3, full))[0].id, q.id);
  assert.ok(
    (
      await submit(db, "workshop", {
        ...note,
        revision: 3,
        question: q.id,
        kind: "worked",
      })
    ).id,
  );
});
