import { z } from "zod";
import { id, resolve, type Library } from "./library.ts";
import { read } from "./revisions.ts";

export type Item = Library["items"][number];
const outcomes = ["worked", "friction", "inconclusive"] as const;
export const revision = z.number().int().positive();

// Catch common paste accidents. The sender still has to abstract and
// de-identify both the observation and its evidence before sending them.
export const shortText = (limit: number) =>
  z
    .string()
    .trim()
    .min(8)
    .max(limit)
    .refine(
      (s) =>
        !/[\r\n\x00-\x1f]|`{3}|-----BEGIN |\bBearer\s|\b[a-f0-9]{48,}\b|:\/\/|(?:^|\s)\/(?:home|Users|var|tmp)\/|\S+@\S+\.\S+/i.test(
          s,
        ),
      "Send one abstract sentence without links, paths, addresses, logs or secrets.",
    );

export const submission = z
  .strictObject({
    revision: revision.describe("Library revision actually used for this work"),
    item: id
      .optional()
      .describe("Visible guidance item. Required for an answer."),
    question: z
      .uuid()
      .optional()
      .describe(
        "Only answer after applying this item. Use worked, friction or inconclusive.",
      ),
    kind: z.enum(["gap", "conflict", "suggestion", ...outcomes]),
    lesson: shortText(400).describe(
      "What to change or what happened, without private details",
    ),
    evidence: shortText(400).describe(
      "An observed result or reproducible check, without logs or code",
    ),
  })
  .refine(
    (v) => !v.question || (v.item && outcomes.some((kind) => kind === v.kind)),
    "An answer needs the requested item and an outcome.",
  );

async function digest(fields: unknown[]) {
  const bytes = new TextEncoder().encode(JSON.stringify(fields));
  const hash = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(hash), (n) =>
    n.toString(16).padStart(2, "0"),
  ).join("");
}

export function fingerprint(item: Item) {
  return digest([item.id, item.kind, item.title, item.summary, item.body]);
}

export function visible(library: Library, project: string, item: string) {
  return resolve(library, project)?.items.find((i) => i.id === item);
}

export type Problem = { error: string; status: 400 | 404 | 409 | 429 };

export async function submit(
  db: D1Database,
  project: string,
  input: z.infer<typeof submission>,
): Promise<{ id: string } | Problem> {
  const { revision, item, question, kind, lesson, evidence } = input;
  const key = await digest([
    project,
    revision,
    item,
    question,
    kind,
    lesson,
    evidence,
  ]);
  const exists = () =>
    db.prepare("SELECT 1 FROM feedback WHERE id=?").bind(key).first();
  if (await exists()) return { id: key };

  const latest = await read(db);
  const seen = revision === latest.revision ? latest : await read(db, revision);
  const current = resolve(latest.library, project);
  const original = resolve(seen.library, project);
  if (
    !current ||
    !original ||
    current.project !== project ||
    original.project !== project
  )
    return { status: 404, error: "Unknown project or revision." };
  const used = original.items.find((i) => i.id === item);
  const now = current.items.find((i) => i.id === item);
  if (item && (!used || !now)) return { status: 404, error: "Unknown item." };
  const hash = question && used ? await fingerprint(used) : null;
  if (question && (!now || hash !== (await fingerprint(now))))
    return {
      status: 409,
      error: "Guidance changed. Only answer for guidance you actually tried.",
    };

  // Publication, withdrawal and competing answers can all race this call.
  // Recheck mutable conditions in the insertion itself. A unique question
  // makes the answer row the only record of whether a question was answered.
  const status =
    kind === "worked" || kind === "inconclusive" ? "noted" : "open";
  const result = await db
    .prepare(
      `
    INSERT INTO feedback
      (id,project,revision,received_revision,item,question,kind,lesson,evidence,status)
    SELECT ?1,?2,?3,?4,?5,?6,?7,?8,?9,?10
    WHERE (SELECT max(revision) FROM revisions)=?4
      AND CASE WHEN ?6 IS NOT NULL THEN EXISTS (
        SELECT 1 FROM questions WHERE id=?6 AND project=?2 AND item=?5
        AND revision<=?3 AND fingerprint=?11 AND withdrawn IS NULL AND expires>unixepoch()
      ) ELSE (
        (SELECT count(*) FROM feedback WHERE project=?2 AND question IS NULL
          AND created>unixepoch()-86400)<20 AND
        (SELECT count(*) FROM feedback WHERE project=?2 AND question IS NULL AND status='open')<20
      ) END
    ON CONFLICT DO NOTHING
  `,
    )
    .bind(
      key,
      project,
      revision,
      latest.revision,
      item ?? null,
      question ?? null,
      kind,
      lesson,
      evidence,
      status,
      hash,
    )
    .run();
  if (result.meta.changes || (await exists())) return { id: key };
  const currentRevision = await db
    .prepare("SELECT max(revision) FROM revisions")
    .first<number>("max(revision)");
  if (currentRevision !== latest.revision)
    return {
      status: 409,
      error: "Library changed during submission. Retry the same report.",
    };
  if (question)
    return { status: 409, error: "Question unavailable or already answered." };
  return {
    status: 429,
    error: "Project report limit reached. Keep the observation locally.",
  };
}

type Question = {
  id: string;
  item: string;
  prompt: string;
  expires: number;
  fingerprint: string;
};

// Only surface questions for guidance whose full text is being delivered.
// Nothing about the owner’s private source report goes back to a project.
export async function questionsFor(
  db: D1Database,
  project: string,
  revision: number,
  delivered: Item[],
) {
  if (!delivered.length) return [];
  const { results } = await db
    .prepare(
      `
    SELECT id,item,prompt,expires,fingerprint FROM questions q
    WHERE project=? AND revision<=? AND withdrawn IS NULL AND expires>unixepoch()
      AND NOT EXISTS (SELECT 1 FROM feedback WHERE question=q.id)
    ORDER BY expires,id
  `,
    )
    .bind(project, revision)
    .all<Question>();
  const questions = [];
  for (const { id, item, prompt, expires, fingerprint: hash } of results) {
    const match = delivered.find((i) => i.id === item);
    if (match && (await fingerprint(match)) === hash) {
      questions.push({ id, item, prompt, expires });
      if (questions.length === 2) break;
    }
  }
  return questions;
}
