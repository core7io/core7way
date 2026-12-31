// Writes only to the disposable local demo. Run after test/smoke.mjs.
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { chromium } from "playwright";
import sample from "../examples/library.json" with { type: "json" };

const host = "http://127.0.0.1:8798";
const { OWNER_TOKEN, READERS, CONTRIBUTORS } = JSON.parse(
  readFileSync("keys.private.json"),
);
assert.ok(
  JSON.parse(READERS)["*"] && JSON.parse(CONTRIBUTORS).workshop,
  "Use the demo credentials",
);
async function library(snapshot) {
  const response = await fetch(host + "/admin/library", {
    redirect: "error",
    method: snapshot ? "PUT" : "GET",
    headers: {
      Authorization: "Bearer " + OWNER_TOKEN,
      "Content-Type": "application/json",
    },
    body: snapshot ? JSON.stringify(snapshot) : undefined,
  });
  assert.equal(response.status, 200);
  return response.json();
}
const initial = await library();
assert.equal(
  initial.library.profiles[1]?.id,
  "workshop",
  "Run the local demo first",
);
const baseline = await library({ revision: initial.revision, library: sample });
const browser = await chromium.launch({
  executablePath:
    process.env.CHROMIUM_PATH ??
    ["/usr/bin/chromium", "/usr/bin/google-chrome-stable"].find(existsSync),
});
try {
  const context = await browser.newContext({
    viewport: { width: 1280, height: 840 },
    hasTouch: true,
  });
  const page = await context.newPage();
  page.setDefaultTimeout(6000);
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => {
    if (/Content Security Policy/i.test(m.text())) errors.push(m.text());
  });
  const at = (id) => page.locator("#" + id);
  const click = (id) => at(id).click();
  const narrow = async (width) => {
    await page.setViewportSize({ width, height: 760 });
    assert.ok(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
      "Page overflows at " + width,
    );
  };
  await page.goto(host);
  await at("token").fill(OWNER_TOKEN);
  await at("token").press("Enter");
  await at("profiles").selectOption("workshop");
  await at("search").fill("absent");
  assert.equal(await at("list").innerText(), "No matching items.");
  await at("search").press("Escape");
  await at("search").fill("equipment lending");
  await at("search").press("ArrowDown");
  await page.keyboard.press("Enter");
  await click("edit-item");
  assert.equal(await at("field-title").inputValue(), "Equipment lending");
  const title = "Tools and equipment";
  await at("field-title").fill(title);
  await at("field-summary").fill("UI for managing equipment and due dates.");
  await at("field-body").fill("Use [[missing-guide]].\n\nReview by 2020-01-01");
  await click("profiles-tab");
  await page
    .locator(".delivery")
    .filter({ hasText: "Lending acceptance" })
    .locator("select")
    .selectOption("always");
  await click("items");
  await at("draft-search").fill("tools and equipment");
  await at("draft-search").press("Enter");
  await click("review");
  await at("task").fill("UI");
  await at("task").press("Enter");
  await page
    .locator("#comparison article:last-child > details > summary", {
      hasText: title,
    })
    .waitFor();
  assert.equal(await at("preview-project").inputValue(), "workshop");
  assert.match(await at("impact").innerText(), /1 new default/);
  assert.match(await at("maintenance").innerText(), /missing-guide/);
  assert.match(await at("maintenance").innerText(), /Review due/);
  await narrow(360);
  await at("back-edit").tap();
  assert.equal(await at("field-title").inputValue(), title);
  await narrow(320);
  await click("review");
  await at("save").click();
  await page.keyboard.press("Escape");
  await click("save");
  // A second editor publishes after review. Keep their other change.
  const other = await library();
  other.library.items[1].title = "Someone else's title";
  other.library.items[0].summary = "A separately changed summary.";
  await library(other);
  await click("publish");
  await at("conflict").waitFor();
  await narrow(375);
  await click("resolve");
  assert.match(await at("error").innerText(), /Choose a version/);
  await page.locator("#choices select").selectOption("draft");
  await click("resolve");
  assert.equal(await at("field-title").inputValue(), title);
  await click("review");
  await click("save");
  await click("publish");
  await at("workspace").waitFor();
  const saved = await library();
  assert.equal(saved.library.items[1].title, title);
  assert.equal(saved.library.items[0].summary, other.library.items[0].summary);
  assert.equal(saved.revision, baseline.revision + 2);
  await click("edit");
  await click("history-open");
  await at("history").selectOption(String(baseline.revision));
  const row = page
    .locator("#historical details")
    .filter({ hasText: "equipment-loans" });
  await row.locator("summary").first().click();
  await row
    .getByRole("button", { name: "Restore this record" })
    .first()
    .click();
  await page.locator("#versions [data-close]").click();
  await click("json-open");
  const restored = JSON.parse(await at("json").inputValue());
  assert.equal(restored.items[1].title, sample.items[1].title);
  assert.equal(restored.items[0].summary, other.library.items[0].summary);
  await at("json").fill("{}");
  await click("apply");
  await page.locator('#exchange [role="alert"]:not(:empty)').waitFor();
  await at("json").fill(JSON.stringify(sample));
  await click("apply");
  await at("exchange").waitFor({ state: "hidden" });
  await click("profiles-tab");
  await click("add");
  await at("identifier").fill("extra-profile");
  await at("identifier").press("Enter");
  await at("field-parent").selectOption("team");
  await click("review");
  await page.locator("#impact button", { hasText: "extra-profile" }).waitFor();
  await narrow(1280);
  await click("back-edit");
  page.once("dialog", (d) => d.accept());
  await click("cancel");
  assert.equal((await library()).revision, saved.revision);

  // A selective history removal clears assignments. Restoring a profile
  // independently can reintroduce an old assignment the form must repair.
  await click("edit");
  const extra = structuredClone(saved.library);
  extra.items.push({ ...extra.items[0], id: "temporary-item" });
  extra.profiles[0].always.push("temporary-item");
  await click("json-open");
  await at("json").fill(JSON.stringify(extra));
  await click("apply");
  await click("history-open");
  const historyChoice = async (summary, label) => {
    const section = page.locator("#historical details").filter({
      has: page.locator("summary", { hasText: summary }),
    });
    await section.locator("summary").click();
    await section.getByRole("button", { name: label }).click();
  };
  await historyChoice("Item · temporary-item", "Remove from draft");
  await page.locator("#versions [data-close]").click();
  await click("json-open");
  assert.deepEqual(JSON.parse(await at("json").inputValue()), saved.library);
  await page.locator("#exchange [data-close]").click();
  await at("draft-search").fill("equipment-loans");
  await at("draft-search").press("Enter");
  page.once("dialog", (d) => d.accept());
  await page.locator("#fields .danger").click();
  await click("history-open");
  await historyChoice("Profile · team", "Restore this record");
  await page.locator("#versions [data-close]").click();
  const missing = page
    .locator(".delivery")
    .filter({ hasText: "equipment-loans (missing)" });
  await missing.locator("select").selectOption("");
  assert.equal(await missing.count(), 0);
  await click("review");
  await at("save").click();
  await page.keyboard.press("Escape");
  page.once("dialog", (d) => d.accept());
  await click("cancel");

  // A competing profile assignment to a locally removed item remains
  // visible for repair instead of silently accepting or losing the change.
  await click("edit");
  await at("draft-search").fill("equipment-loans");
  await at("draft-search").press("Enter");
  page.once("dialog", (d) => d.accept());
  await page.locator("#fields .danger").click();
  const concurrent = await library();
  concurrent.library.profiles[1].always.push("equipment-loans");
  await library(concurrent);
  await click("review");
  await click("resolve");
  await click("profiles-tab");
  await at("draft-search").fill("workshop");
  await at("draft-search").press("Enter");
  await missing.locator("select").selectOption("");
  await click("review");
  await at("save").click();
  await page.keyboard.press("Escape");
  await click("back-edit");
  await click("items");
  await at("field-body").fill("An updated body with a trailing newline.\n");
  await click("review");
  await click("save");
  // Commit the request but interrupt the response, then retry the same draft.
  await page.route(
    "**/admin/library",
    async (route) => {
      const committed = await route.fetch();
      assert.equal(committed.status(), 200);
      await route.abort();
    },
    { times: 1 },
  );
  await click("publish");
  await page.locator('#confirm-publish [role="alert"]:not(:empty)').waitFor();
  await click("publish");
  await at("workspace").waitFor();
  const retried = await library();
  assert.equal(retried.revision, concurrent.revision + 2);
  assert.equal(
    retried.library.items[0].body,
    "An updated body with a trailing newline.",
  );

  // Keep a pasted import when another owner publishes during validation.
  await click("edit");
  await click("json-open");
  const imported = structuredClone(retried.library);
  imported.items[0].title = "Pasted title";
  await at("json").fill(JSON.stringify(imported));
  retried.library.profiles[0].notes = "Newer profile note";
  await library(retried);
  await click("apply");
  await click("resolve");
  await click("json-open");
  const merged = JSON.parse(await at("json").inputValue());
  assert.equal(merged.items[0].title, "Pasted title");
  assert.equal(merged.profiles[0].notes, "Newer profile note");
  await page.locator("#exchange [data-close]").click();
  page.once("dialog", (d) => d.accept());
  await click("cancel");
  assert.equal((await library()).revision, retried.revision + 1);
  assert.deepEqual(errors, []);
  console.log(
    "Owner editor, search, mobile preview, recovery, history and import passed",
  );
} finally {
  await browser.close();
}
