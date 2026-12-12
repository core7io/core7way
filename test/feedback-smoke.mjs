import assert from "node:assert/strict";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

export async function checkFeedback({
  base,
  req,
  headers,
  owner,
  reader,
  contributors,
  sample,
  revision,
}) {
  const { workshop, studio } = contributors;
  const page = async (view) =>
    (await req("/admin/feedback?view=" + view, owner)).json();
  const post = (token, data) => req("/api/feedback", token, data, "POST");
  const ctx = (token, project) =>
    req("/api/context", token, { project }, "POST");
  const item = "equipment-loans";
  const library = structuredClone(sample);
  library.profiles.push({
    id: "studio",
    parent: "team",
    exclude: ["loan-checks"],
  });
  library.profiles[0].always = [item];
  async function publish() {
    const r = await req("/admin/library", owner, { revision, library });
    assert.equal(r.status, 200);
    revision = (await r.json()).revision;
  }
  await publish();
  const before = await page("open");
  const data = {
    item,
    revision,
    kind: "gap",
    lesson: "Explain how to handle early returns.",
    evidence: "The early return example had no expected result.",
  };
  assert.equal((await req("/admin/feedback", studio)).status, 401);
  assert.equal((await ctx(owner, "studio")).status, 401);
  assert.equal((await ctx(workshop, "studio")).status, 404);
  assert.equal((await post(reader, data)).status, 403);
  assert.equal(
    (await post(studio, { ...data, item: "loan-checks" })).status,
    404,
  );
  assert.equal(
    (await post(studio, { ...data, project: "workshop" })).status,
    400,
  );
  assert.equal(
    (await post(workshop, { ...data, lesson: "a".repeat(9000) })).status,
    413,
  );

  const replies = await Promise.all([
    post(workshop, data),
    post(workshop, data),
  ]);
  const [first, second] = await Promise.all(replies.map((r) => r.json()));
  assert.ok(first.id);
  assert.equal(first.id, second.id);
  const open = await page("open");
  assert.ok(
    open.entries.some((f) => f.project === "workshop" && f.id === first.id),
  );
  assert.ok(
    !JSON.stringify(await (await ctx(studio, "studio")).json()).includes(
      data.evidence,
    ),
  );

  library.items.find((i) => i.id === item).body +=
    "\nCheck early returns against the agreed date. Trial " + revision;
  await publish();
  const address = {
    action: "address",
    id: first.id,
    version: 1,
    revision,
    item,
  };
  assert.equal((await req("/admin/feedback", owner, address)).status, 200);
  assert.equal((await req("/admin/feedback", owner, address)).status, 409);
  const request = {
    project: "studio",
    item,
    prompt: "Did the early return check resolve the case?",
    revision,
    source: first.id,
  };
  const response = await req("/admin/questions", owner, request);
  assert.equal(response.status, 200);
  const { id } = await response.json();
  assert.equal((await req("/admin/questions", owner, request)).status, 409);
  assert.equal(
    (await (await ctx(reader, "studio")).json()).questions,
    undefined,
  );
  assert.equal(
    (await (await ctx(workshop, "workshop")).json()).questions,
    undefined,
  );

  const client = new Client({ name: "feedback-test", version: "1" });
  await client.connect(
    new StreamableHTTPClientTransport(new URL("/mcp", base), {
      requestInit: { headers: headers(studio) },
    }),
  );
  try {
    const { tools } = await client.listTools();
    assert.deepEqual(tools.map((t) => t.name).sort(), [
      "context",
      "feedback",
      "get",
    ]);
    assert.equal(
      tools.find((t) => t.name === "feedback").annotations.readOnlyHint,
      false,
    );
    const call = (name, args) => client.callTool({ name, arguments: args });
    const view = JSON.parse(
      (await call("context", { project: "studio" })).content[0].text,
    );
    const received = view.questions.find((q) => q.id === id);
    const fetched = JSON.parse(
      (await call("get", { project: "studio", id: item, revision })).content[0]
        .text,
    );
    assert.deepEqual(fetched.questions, view.questions);
    assert.deepEqual(received, {
      id,
      item,
      prompt: request.prompt,
      expires: received.expires,
    });
    for (const secret of [data.lesson, data.evidence, first.id, "workshop"])
      assert.ok(!JSON.stringify(view).includes(secret));
    const answer = {
      item,
      revision,
      question: id,
      kind: "worked",
      lesson: "The early return rule was useful.",
      evidence: "All three return scenarios now have a clear result.",
    };
    assert.equal((await post(workshop, answer)).status, 409);
    assert.equal(
      (await call("feedback", { ...answer, project: "workshop" })).isError,
      true,
    );
    const result = await call("feedback", answer);
    assert.equal(result.isError, false);
    assert.equal(
      JSON.parse(result.content[0].text).id,
      (await (await post(studio, answer)).json()).id,
    );
    assert.equal(
      (await call("feedback", { ...answer, kind: "friction" })).isError,
      true,
    );
    assert.equal(
      (await (await ctx(studio, "studio")).json()).questions,
      undefined,
    );
    const after = await page("questions");
    for (const key of ["sent", "answered", "follow_ups", "worked"])
      assert.equal(after.questions[key], before.questions[key] + 1);
    const history = await (await req("/admin/library", owner)).json();
    assert.equal(history.revision, revision);
    for (const privateText of [answer.evidence, data.evidence, request.prompt])
      assert.ok(!JSON.stringify(history).includes(privateText));
  } finally {
    await client.close();
  }
  console.log(
    "Local project push, private review, linked question, cross-project outcome and HTTP/MCP checks passed",
  );
}
