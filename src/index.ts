import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { z } from "zod";
import { schema, resolve, brief, id, type Library } from "./library.ts";

type Bindings = Env;
type Row = { revision: number; library: string };
type Snapshot = { revision: number; library: Library };
const app = new Hono<{ Bindings: Bindings; Variables: { scope: string } }>();
app.use("*", bodyLimit({ maxSize: 1500000 }));
app.use("*", async (c, next) => {
  c.header("Cache-Control", "private, no-store");
  if (
    c.req.header("Origin") &&
    c.req.header("Origin") !== new URL(c.req.url).origin
  )
    return c.text("Invalid origin", 403);
  const admin = c.req.path.startsWith("/admin/");
  const readers: Record<string, string> = admin
    ? {}
    : JSON.parse(c.env.READERS || "{}");
  const verifyToken = (token: string) => {
    if (token.length < 32) return false;
    const enc = new TextEncoder();
    const match = (v: string) =>
      !!v &&
      v.length === token.length &&
      crypto.subtle.timingSafeEqual(enc.encode(v), enc.encode(token));
    if (admin) return match(c.env.OWNER_TOKEN);
    const scope = Object.keys(readers).find((k) => match(readers[k]));
    if (!scope) return false;
    c.set("scope", scope);
    return true;
  };
  const token = c.req
    .header("Authorization")
    ?.match(/^Bearer ([a-zA-Z0-9_-]+)$/)?.[1];
  if (!token || !verifyToken(token)) return c.text("Unauthorized", 401);
  await next();
});
async function read(db: D1Database, revision?: number): Promise<Snapshot> {
  const row = await (
    revision
      ? db.prepare("SELECT * FROM revisions WHERE revision=?").bind(revision)
      : db.prepare("SELECT * FROM revisions ORDER BY revision DESC LIMIT 1")
  ).first<Row>();
  return row
    ? { revision: row.revision, library: JSON.parse(row.library) }
    : { revision: 0, library: { format: 1, profiles: [], items: [] } };
}
app.get("/admin/library", async (c) => {
  const rev = c.req.query("revision");
  if (rev && !/^[1-9]\d*$/.test(rev)) return c.text("Invalid revision", 400);
  const snapshot = await read(c.env.DB, Number(rev));
  return rev && !snapshot.revision
    ? c.text("Unknown revision", 404)
    : c.json(snapshot);
});
app.get("/admin/history", async (c) =>
  c.json(
    (
      await c.env.DB.prepare(
        "SELECT revision,created FROM revisions ORDER BY revision DESC LIMIT 100",
      ).all()
    ).results,
  ),
);
app.put("/admin/library", async (c) => {
  const input = z
    .strictObject({ revision: z.number().int().nonnegative(), library: schema })
    .safeParse(await c.req.json().catch(() => null));
  if (!input.success)
    return c.json({ error: input.error.issues.slice(0, 5) }, 400);
  const { revision, library } = input.data;
  const result = await c.env.DB.prepare(
    "INSERT INTO revisions(revision,library) SELECT ?,? WHERE (SELECT coalesce(max(revision),0) FROM revisions)=?",
  )
    .bind(revision + 1, JSON.stringify(library), revision)
    .run();
  return result.meta.changes
    ? c.json({ revision: revision + 1 })
    : c.text("Library changed. Reload before publishing.", 409);
});
const project = z.string().min(1).max(200);
const context = z.strictObject({
  project,
  task: z.string().max(2000).default(""),
});
const get = z.strictObject({
  project,
  id,
  revision: z.number().int().positive(),
});
function query(
  snapshot: Snapshot,
  scope: string,
  input: z.infer<typeof context> | z.infer<typeof get>,
) {
  const { library, revision } = snapshot;
  const view = resolve(library, input.project);
  if (!view || (scope !== "*" && scope !== view.project))
    return { error: "Unknown project" };
  if ("id" in input) {
    if (input.revision !== revision)
      return { error: "Revision changed. Refresh context." };
    const item = view.items.find((i) => i.id === input.id);
    return item ? { revision, item } : { error: "Unknown item" };
  }
  return { revision, ...brief(view, input.task) };
}
app.post("/api/:operation", async (c) => {
  const op = c.req.param("operation");
  if (op !== "context" && op !== "get") return c.notFound();
  const parsed = (op === "context" ? context : get).safeParse(
    await c.req.json().catch(() => null),
  );
  if (!parsed.success) return c.text("Invalid request", 400);
  const result = query(await read(c.env.DB), c.get("scope"), parsed.data);
  return c.json(
    result,
    "error" in result
      ? result.error?.startsWith("Revision")
        ? 409
        : 404
      : 200,
  );
});
app.post("/mcp", async (c) => {
  const server = new McpServer({ name: "core7way", version: "0.1.0" });
  const run = async (input: z.infer<typeof context> | z.infer<typeof get>) => {
    const result = query(await read(c.env.DB), c.get("scope"), input);
    return {
      isError: "error" in result,
      content: [{ type: "text" as const, text: JSON.stringify(result) }],
    };
  };
  server.registerTool(
    "context",
    {
      description:
        "Find relevant project guidance by ID or GitHub remote and a short task description. Returns a revision for get.",
      inputSchema: context.shape,
      annotations: { readOnlyHint: true },
    },
    run,
  );
  server.registerTool(
    "get",
    {
      description:
        "Read one complete Skill, pattern or reference at the context revision. Refresh context on conflict.",
      inputSchema: get.shape,
      annotations: { readOnlyHint: true },
    },
    run,
  );
  const transport = new WebStandardStreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
  });
  await server.connect(transport);
  return transport.handleRequest(c.req.raw);
});
app.all("/mcp", (c) => c.text("POST only", 405, { Allow: "POST" }));
export default app;
