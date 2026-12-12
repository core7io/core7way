import { z } from "zod";
import { id, resolve } from "./library.ts";
import { read, type Snapshot } from "./revisions.ts";
import {
  fingerprint,
  revision,
  shortText,
  visible,
  type Problem,
} from "./feedback.ts";

const reportId = z.string().regex(/^[0-9a-f]{64}$/);
export const requestQuestion = z.strictObject({
  project: id,
  item: id,
  revision,
  prompt: shortText(300),
  source: reportId.optional(),
});
export const withdrawQuestion = z.strictObject({ id: z.uuid() });
const expected = { id: reportId, version: z.number().int().positive() };
export const decision = z.discriminatedUnion("action", [
  z.strictObject({
    ...expected,
    action: z.literal("address"),
    revision,
    item: id.optional(),
  }),
  z.strictObject({
    ...expected,
    action: z.enum(["close", "reopen", "redact"]),
  }),
]);

type Result = { ok: true } | Problem;

export async function ask(
  db: D1Database,
  enabled: string[],
  input: z.infer<typeof requestQuestion>,
): Promise<{ id: string } | Problem> {
  const { project, item, prompt, source, revision } = input;
  const latest = await read(db);
  if (latest.revision !== revision)
    return {
      status: 409,
      error: "Library changed. Reopen the library before asking.",
    };
  const target = visible(latest.library, project, item);
  if (!enabled.includes(project) || !target)
    return {
      status: 400,
      error: "Choose an enabled project and an item it receives.",
    };

  const key = crypto.randomUUID();
  const result = await db
    .prepare(
      `
    INSERT INTO questions (id,project,item,revision,fingerprint,prompt,source,source_revision)
    SELECT ?1,?2,?3,?4,?5,?6,?7,(SELECT addressed_revision FROM feedback WHERE id=?7)
    WHERE (SELECT max(revision) FROM revisions)=?4
      AND (?7 IS NULL OR EXISTS (
        SELECT 1 FROM feedback WHERE id=?7 AND status='addressed' AND project<>?2
          AND addressed_item=?3 AND addressed_hash=?5
      ))
      AND NOT EXISTS (
        SELECT 1 FROM questions q LEFT JOIN feedback f ON f.question=q.id
        WHERE q.project=?2 AND q.withdrawn IS NULL AND (
          (q.item=?3 AND q.source_revision=(SELECT addressed_revision FROM feedback WHERE id=?7)
            AND (q.expires>unixepoch() OR f.id IS NOT NULL))
          OR (q.item=?3 AND q.fingerprint=?5 AND q.prompt=?6
            AND q.expires>unixepoch() AND f.id IS NULL)
        )
      )
      AND (SELECT count(*) FROM questions q WHERE project=?2
        AND withdrawn IS NULL AND expires>unixepoch()
        AND NOT EXISTS (SELECT 1 FROM feedback WHERE question=q.id))<10
  `,
    )
    .bind(
      key,
      project,
      item,
      revision,
      await fingerprint(target),
      prompt,
      source ?? null,
    )
    .run();
  return result.meta.changes
    ? { id: key }
    : {
        status: 409,
        error:
          "Check for an existing request, a changed item or ten outstanding questions. Follow-ups need a different project.",
      };
}

export async function withdraw(db: D1Database, key: string): Promise<Result> {
  const result = await db
    .prepare(
      `
    UPDATE questions SET withdrawn=unixepoch(),prompt='' WHERE id=? AND withdrawn IS NULL
      AND NOT EXISTS (SELECT 1 FROM feedback WHERE question=questions.id)
  `,
    )
    .bind(key)
    .run();
  return result.meta.changes
    ? { ok: true }
    : { status: 409, error: "Question already withdrawn or answered." };
}

// A profile-only fix changes inherited notes, item visibility or defaults.
function profile(snapshot: Snapshot, project: string) {
  const view = resolve(snapshot.library, project);
  return (
    view &&
    JSON.stringify([
      view.notes,
      [...view.always].sort(),
      view.items.map((i) => i.id).sort(),
    ])
  );
}

async function verifyChange(
  db: D1Database,
  project: string,
  seen: number,
  published: number,
  item?: string,
) {
  if (published <= seen) return;
  const after = await read(db, published);
  if (!after.revision || (item && !visible(after.library, project, item)))
    return;
  const before = await read(db, published - 1);
  const original = seen === published - 1 ? before : await read(db, seen);
  const value = async (snapshot: Snapshot) => {
    if (!item) return profile(snapshot, project);
    // Adding an unchanged item to a profile is a profile fix. Only a
    // change to the item itself qualifies for cross-project confirmation.
    const entry = snapshot.library.items.find((i) => i.id === item);
    return entry && fingerprint(entry);
  };
  const changed = await value(after);
  if (
    !changed ||
    changed === (await value(before)) ||
    changed === (await value(original))
  )
    return;
  return { hash: item ? changed : null };
}

export async function decide(
  db: D1Database,
  input: z.infer<typeof decision>,
): Promise<Result> {
  const { id, version, action } = input;
  const conflict = {
    status: 409,
    error: "Report changed or has a follow-up. Refresh the inbox.",
  } as const;
  if (action === "redact") {
    // Keep the receipt and outcome so retries cannot resurrect removed text.
    const result = await db
      .prepare(
        `
      UPDATE feedback SET lesson=NULL,evidence=NULL,version=version+1,
        decided=coalesce(decided,unixepoch()),status=CASE WHEN status='open' THEN 'closed' ELSE status END
      WHERE id=? AND version=? AND lesson IS NOT NULL
    `,
      )
      .bind(id, version)
      .run();
    return result.meta.changes ? { ok: true } : conflict;
  }
  let hash: string | null = null;
  if (input.action === "address") {
    const report = await db
      .prepare(
        "SELECT project,revision,received_revision FROM feedback WHERE id=? AND version=?",
      )
      .bind(id, version)
      .first<{
        project: string;
        revision: number;
        received_revision: number;
      }>();
    if (!report) return conflict;
    if (input.revision <= report.received_revision)
      return {
        status: 400,
        error: "Link a revision published after this report arrived.",
      };
    const verified = await verifyChange(
      db,
      report.project,
      report.revision,
      input.revision,
      input.item,
    );
    if (!verified)
      return {
        status: 400,
        error:
          "Choose a later revision that changed the selected guidance or the reporting project's profile. Unchanged or reverted content cannot count.",
      };
    hash = verified.hash;
  }
  const status =
    action === "address" ? "addressed" : action === "close" ? "closed" : "open";
  const result = await db
    .prepare(
      `
    UPDATE feedback SET status=?1,version=version+1,
      decided=CASE WHEN ?1='open' THEN NULL ELSE unixepoch() END,
      addressed_revision=?2,addressed_item=?3,addressed_hash=?4
    WHERE id=?5 AND version=?6 AND lesson IS NOT NULL
      AND ((status='open' AND ?1<>'open') OR (status IN ('closed','addressed') AND ?1='open'))
      AND NOT EXISTS (SELECT 1 FROM questions WHERE source=?5 AND withdrawn IS NULL)
  `,
    )
    .bind(
      status,
      input.action === "address" ? input.revision : null,
      input.action === "address" ? (input.item ?? null) : null,
      hash,
      id,
      version,
    )
    .run();
  return result.meta.changes ? { ok: true } : conflict;
}
