import assert from "node:assert/strict";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import sample from "../examples/library.json" with { type: "json" };
import { readFileSync } from "node:fs";
const base = "http://127.0.0.1:8798";
const {
  OWNER_TOKEN: owner,
  READERS,
  CONTRIBUTORS,
} = JSON.parse(readFileSync("keys.private.json"));
const reader = JSON.parse(READERS)["*"];
const headers = (token) => ({
  Authorization: "Bearer " + token,
  "Content-Type": "application/json",
});
const req = (path, token, data, method = "PUT") =>
  fetch(base + path, {
    headers: headers(token),
    method: data ? method : "GET",
    body: JSON.stringify(data),
  });
const path = "/admin/library";
assert.equal((await req(path, reader)).status, 401);
const { revision, library } = await (await req(path, owner)).json();
assert.ok(
  !revision || library.profiles[1]?.id === "workshop",
  "Use an empty local database",
);
const body = { revision, library: sample };
assert.equal((await req(path, reader, body)).status, 401);
assert.equal((await req(path, owner, body)).status, 200);
assert.equal((await req(path, owner, body)).status, 409);
assert.equal(
  (
    await req(
      "/api/get",
      reader,
      { project: "workshop", id: "loan-checks", revision: revision + 2 },
      "POST",
    )
  ).status,
  409,
);
const list = await fetch(base + "/mcp", {
  method: "POST",
  headers: {
    ...headers(reader),
    Accept: "application/json, text/event-stream",
  },
  body: JSON.stringify({ jsonrpc: "2.0", method: "tools/list", id: 1 }),
});
assert.equal(list.status, 200);
assert.equal(list.headers.get("Cache-Control"), "private, no-store");
await list.body?.cancel();
const c = new Client({ name: "test", version: "1" });
await c.connect(
  new StreamableHTTPClientTransport(new URL("/mcp", base), {
    requestInit: { headers: headers(reader) },
  }),
);
assert.equal((await c.listTools()).tools.length, 2);
const call = async (name, args) =>
  JSON.parse((await c.callTool({ name, arguments: args })).content[0].text);
const view = await call("context", { project: "workshop", task: "equipment" });
assert.equal(view.revision, revision + 1);
const item = await call("get", {
  project: view.project,
  revision: view.revision,
  id: "equipment-loans",
});
assert.match(item.item.body, /borrower/);
await c.close();
console.log("Local D1, owner, reader, concurrency and MCP checks passed");

const contributors = JSON.parse(CONTRIBUTORS ?? "{}");
if (contributors.workshop && contributors.studio) {
  const { checkFeedback } = await import("./feedback-smoke.mjs");
  await checkFeedback({
    base,
    req,
    headers,
    owner,
    reader,
    contributors,
    sample,
    revision: view.revision,
  });
}
