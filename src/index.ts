import { Hono, type Context } from "hono";
import { bodyLimit } from "hono/body-limit";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { z } from "zod";
import { schema, resolve, brief, id } from "./library.ts";
import { preview } from "./preview.ts";
import { access, matches } from "./access.ts";
import { read } from "./revisions.ts";
import { questionsFor, submission, submit } from "./feedback.ts";
import {
  ask,
  decide,
  decision,
  requestQuestion,
  withdraw,
  withdrawQuestion,
} from "./review.ts";
import { filters, report } from "./report.ts";

type App = {
  Bindings: Env;
  Variables: { scope: string; contributor: boolean };
};
const app = new Hono<App>();
app.use("/api/feedback", bodyLimit({ maxSize: 8192 }));
app.use("*", bodyLimit({ maxSize: 1500000 }));
app.use("*", async (c, next) => {
  // MCP returns its own Response, so apply the policy after the handler runs.
  await next();
  c.header("Cache-Control", "private, no-store");
});
app.use("*", async (c, next) => {
  if (
    c.req.header("Origin") &&
    c.req.header("Origin") !== new URL(c.req.url).origin
  )
    return c.text("Invalid origin", 403);
  const token = c.req
    .header("Authorization")
    ?.match(/^Bearer ([a-zA-Z0-9_-]{32,})$/)?.[1];
  if (!token) return c.text("Unauthorized", 401);
  if (c.req.path.startsWith("/admin/")) {
    if (!matches(c.env.OWNER_TOKEN, token)) return c.text("Unauthorized", 401);
  } else {
    const { readers, contributors } = access(c.env);
    const reader = readers.find(([, value]) => matches(value, token));
    const grant =
      reader ?? contributors.find(([, value]) => matches(value, token));
    if (!grant) return c.text("Unauthorized", 401);
    c.set("scope", grant[0]);
    c.set("contributor", !reader);
  }
  await next();
});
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
const publication = z.strictObject({
  revision: z.number().int().nonnegative(),
  library: schema,
});
const previewRequest = publication.extend({
  normalize: z.boolean().optional(),
  project: id.optional(),
  task: z.string().max(2000).default(""),
});
app.post("/admin/preview", async (c) => {
  const input = previewRequest.safeParse(await c.req.json().catch(() => null));
  if (!input.success)
    return c.json({ error: input.error.issues.slice(0, 5) }, 400);
  const { revision, library, project, task } = input.data;
  const latest = await read(c.env.DB);
  if (latest.revision !== revision)
    return c.json(
      {
        error: "Library changed. Compare your draft with the current revision.",
        revision: latest.revision,
      },
      409,
    );
  const result = preview(latest.library, library, project, task);
  if (project && !result.before && !result.after)
    return c.json({ error: "Choose a current or draft profile." }, 400);
  return c.json({
    revision,
    ...result,
    ...(input.data.normalize ? { library } : {}),
  });
});
app.put("/admin/library", async (c) => {
  const input = publication.safeParse(await c.req.json().catch(() => null));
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
const enabled = (env: Env) =>
  access(env).contributors.map(([project]) => project);
app.get("/admin/feedback/count", async (c) => {
  const count = await c.env.DB.prepare(
    "SELECT count(*) AS total FROM feedback WHERE status='open'",
  ).first<number>("total");
  return c.json({ count });
});
app.get("/admin/feedback", async (c) => {
  const options = filters.safeParse(c.req.query());
  if (!options.success) return c.text("Invalid filters", 400);
  return c.json(await report(c.env.DB, enabled(c.env), options.data));
});
app.put("/admin/feedback", async (c) => {
  const input = decision.safeParse(await c.req.json().catch(() => null));
  if (!input.success) return c.text("Invalid decision", 400);
  const result = await decide(c.env.DB, input.data);
  return "error" in result
    ? c.text(result.error, result.status)
    : c.json(result);
});
app.put("/admin/questions", async (c) => {
  const input = requestQuestion.safeParse(await c.req.json().catch(() => null));
  if (!input.success)
    return c.text(
      "Check the item, project and question. Use one sentence without private details or links.",
      400,
    );
  const result = await ask(c.env.DB, enabled(c.env), input.data);
  return "error" in result
    ? c.text(result.error, result.status)
    : c.json(result);
});
app.put("/admin/questions/withdraw", async (c) => {
  const input = withdrawQuestion.safeParse(
    await c.req.json().catch(() => null),
  );
  if (!input.success) return c.text("Invalid question", 400);
  const result = await withdraw(c.env.DB, input.data.id);
  return "error" in result
    ? c.text(result.error, result.status)
    : c.json(result);
});
app.post("/api/feedback", async (c) => {
  if (!c.get("contributor")) return c.text("Contributor access required", 403);
  const input = submission.safeParse(await c.req.json().catch(() => null));
  if (!input.success)
    return c.text(
      "Invalid feedback. Use short, non-sensitive text and include the item and outcome for answers.",
      400,
    );
  const result = await submit(c.env.DB, c.get("scope"), input.data);
  return c.json(result, "error" in result ? result.status : 200);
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
async function query(
  c: Context<App>,
  input: z.infer<typeof context> | z.infer<typeof get>,
) {
  const { library, revision } = await read(c.env.DB);
  const scope = c.get("scope");
  const view = resolve(library, input.project);
  if (!view || (scope !== "*" && scope !== view.project))
    return { error: "Unknown project", status: 404 as const };
  if ("id" in input && input.revision !== revision)
    return {
      error: "Revision changed. Refresh context.",
      status: 409 as const,
    };
  const item = "id" in input && view.items.find((i) => i.id === input.id);
  if ("id" in input && !item)
    return { error: "Unknown item", status: 404 as const };
  const result = item
    ? { revision, item }
    : { revision, ...brief(view, "task" in input ? input.task : "") };
  if (!c.get("contributor")) return result;
  const questions = await questionsFor(
    c.env.DB,
    view.project,
    revision,
    result.item ? [result.item] : result.defaults,
  ).catch(() => {
    console.warn("Feedback questions unavailable");
    return [];
  });
  return questions.length ? { ...result, questions } : result;
}
app.post("/api/:operation", async (c) => {
  const op = c.req.param("operation");
  if (op !== "context" && op !== "get") return c.notFound();
  const parsed = (op === "context" ? context : get).safeParse(
    await c.req.json().catch(() => null),
  );
  if (!parsed.success) return c.text("Invalid request", 400);
  const result = await query(c, parsed.data);
  return "error" in result
    ? c.json({ error: result.error }, result.status)
    : c.json(result);
});
function toolResult(result: object) {
  return {
    isError: "error" in result,
    content: [{ type: "text" as const, text: JSON.stringify(result) }],
  };
}
app.post("/mcp", async (c) => {
  const server = new McpServer({ name: "core7way", version: "0.3.0" });
  const run = async (input: z.infer<typeof context> | z.infer<typeof get>) =>
    toolResult(await query(c, input));
  server.registerTool(
    "context",
    {
      description:
        "Find project guidance by ID or GitHub remote. A short task yields up to three metadata matches. Omit the task to browse. Use the revision for get.",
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
  if (c.get("contributor")) {
    server.registerTool(
      "feedback",
      {
        description:
          "Send a private, evidence-backed observation to the library owner from this project. Omit project, task details, names, code, secrets and logs. Answer a question only after trying its guidance. Never publishes guidance.",
        inputSchema: submission,
        annotations: {
          readOnlyHint: false,
          destructiveHint: false,
          idempotentHint: true,
        },
      },
      async (input) =>
        toolResult(await submit(c.env.DB, c.get("scope"), input)),
    );
  }
  const transport = new WebStandardStreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
  });
  await server.connect(transport);
  return transport.handleRequest(c.req.raw);
});
app.all("/mcp", (c) => c.text("POST only", 405, { Allow: "POST" }));
export default app;
