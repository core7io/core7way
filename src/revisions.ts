import type { Library } from "./library.ts";

type Row = { revision: number; library: string };
export type Snapshot = { revision: number; library: Library };

export async function read(
  db: D1Database,
  revision?: number,
): Promise<Snapshot> {
  const row = await (
    revision
      ? db.prepare("SELECT * FROM revisions WHERE revision=?").bind(revision)
      : db.prepare("SELECT * FROM revisions ORDER BY revision DESC LIMIT 1")
  ).first<Row>();
  return row
    ? { revision: row.revision, library: JSON.parse(row.library) }
    : { revision: 0, library: { format: 1, profiles: [], items: [] } };
}
