import { z } from "zod";
import { fingerprint, visible } from "./feedback.ts";
import { read } from "./revisions.ts";

export const filters = z.strictObject({
  view: z
    .enum(["open", "addressed", "closed", "noted", "questions"])
    .default("open"),
  offset: z.coerce.number().int().min(0).default(0),
});
const pageSize = 20;

type Pending = {
  id: string;
  project: string;
  item: string;
  fingerprint: string;
};

// Aggregate over the whole inbox, independently of the page the owner is reading.
// Only the bounded set of unexpired, unanswered questions needs a visibility check.
export async function report(
  db: D1Database,
  enabled: string[],
  { view, offset }: z.infer<typeof filters>,
) {
  const snapshot = await read(db);
  const projects = enabled
    .filter((p) =>
      snapshot.library.profiles.some((profile) => profile.id === p),
    )
    .sort();
  const page =
    view === "questions"
      ? db
          .prepare(
            `
    SELECT q.id,q.created,q.project,q.revision,q.item,q.prompt,q.expires,q.withdrawn,
      origin.project AS source_project,q.source_revision AS addressed_revision,origin.lesson AS source_lesson,
      f.kind AS answer,f.lesson,f.evidence
    FROM questions q LEFT JOIN feedback f ON f.question=q.id
    LEFT JOIN feedback origin ON origin.id=q.source
    ORDER BY q.created DESC,q.id DESC LIMIT ? OFFSET ?
  `,
          )
          .bind(pageSize + 1, offset)
      : db
          .prepare(
            `
    SELECT f.id,f.project,f.created,f.revision,f.received_revision,f.item,f.kind,f.lesson,f.evidence,
      f.status,f.version,f.decided,f.addressed_item,f.addressed_revision,q.prompt,
      origin.project AS source_project,q.source_revision,f.addressed_hash,
      (SELECT json_group_array(checks.project) FROM questions checks
        WHERE checks.item=f.addressed_item AND checks.source_revision=f.addressed_revision
        AND checks.withdrawn IS NULL AND (checks.expires>unixepoch() OR
          EXISTS (SELECT 1 FROM feedback WHERE question=checks.id))) AS requested,
      (SELECT count(*) FROM questions WHERE source=f.id AND withdrawn IS NULL) AS follow_ups
    FROM feedback f LEFT JOIN questions q ON q.id=f.question
    LEFT JOIN feedback origin ON origin.id=q.source
    WHERE f.status=? ORDER BY f.created ${view === "open" ? "ASC" : "DESC"}, f.id LIMIT ? OFFSET ?
  `,
          )
          .bind(view, pageSize + 1, offset);
  const [inflow, summary, pending, rows] = await db.batch<
    Record<string, unknown>
  >([
    db.prepare(`
      SELECT project,sum(question IS NULL) AS reports,count(question) AS replies,
        sum(status='open') AS open,sum(status='addressed') AS addressed
      FROM feedback GROUP BY project ORDER BY project
    `),
    db.prepare(`
      SELECT count(*) AS sent,count(f.id) AS answered,
        count(CASE WHEN f.id IS NULL AND q.expires<=unixepoch() THEN 1 END) AS expired,
        count(q.source) AS follow_ups,
        count(CASE WHEN q.source IS NOT NULL AND f.kind='worked' THEN 1 END) AS worked,
        count(CASE WHEN q.source IS NOT NULL AND f.kind='friction' THEN 1 END) AS friction,
        count(CASE WHEN q.source IS NOT NULL AND f.kind='inconclusive' THEN 1 END) AS inconclusive
      FROM questions q LEFT JOIN feedback f ON f.question=q.id WHERE q.withdrawn IS NULL
    `),
    db.prepare(`
      SELECT q.id,q.project,q.item,q.fingerprint FROM questions q
      WHERE q.withdrawn IS NULL AND q.expires>unixepoch()
        AND NOT EXISTS (SELECT 1 FROM feedback WHERE question=q.id)
    `),
    page,
  ]);
  const active = new Set<string>();
  const waiting = new Set<string>();
  for (const q of pending.results as Pending[]) {
    waiting.add(q.id);
    const item = visible(snapshot.library, q.project, q.item);
    if (
      projects.includes(q.project) &&
      item &&
      (await fingerprint(item)) === q.fingerprint
    )
      active.add(q.id);
  }
  const entries = await Promise.all(
    rows.results.slice(0, pageSize).map(async (row) => {
      if (view !== "questions") {
        const { addressed_hash, requested, ...entry } = row;
        if (!entry.addressed_item) return entry;
        const item = snapshot.library.items.find(
          (i) => i.id === entry.addressed_item,
        );
        const current = !!item && (await fingerprint(item)) === addressed_hash;
        const asked = new Set<string>(JSON.parse(String(requested)));
        const targets = current
          ? projects.filter(
              (p) =>
                p !== entry.project &&
                !asked.has(p) &&
                visible(snapshot.library, p, item.id),
            )
          : [];
        return { ...entry, current, targets };
      }
      const state = row.withdrawn
        ? "withdrawn"
        : row.answer
          ? "answered"
          : active.has(String(row.id))
            ? "active"
            : waiting.has(String(row.id))
              ? "unavailable"
              : "expired";
      return { ...row, state };
    }),
  );
  return {
    revision: snapshot.revision,
    projects,
    inflow: inflow.results,
    questions: {
      ...summary.results[0],
      active: active.size,
      unavailable: waiting.size - active.size,
    },
    entries,
    offset,
    pageSize,
    more: rows.results.length > pageSize,
  };
}
