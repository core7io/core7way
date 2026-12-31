# Core7 Way

Give coding agents a shared library without committing copies to every repository.
Run one Cloudflare Worker and D1 database in your own account. Connect directly
from an MCP client or use the HTTP API. No Core7 installation or model subscription
is required.

This early release serves one organization per deployment. One owner edits a
versioned library of items and project profiles in the dashboard. Readers receive guidance for an
assigned project. The owner can also invite projects to send private observations
and answer questions about shared guidance. The service never runs Skill content.

## Try it locally

Use Node 24.22+ or 26 and npm. In a clean checkout run

```sh
npm ci
npm run setup -- --demo
npx wrangler d1 execute core7way --local --file schema.sql
npm run dev -- --port 8798
```

Run `node test/smoke.mjs` in another terminal to publish the example to
the **local test database** and exercise MCP with a real client. Use a disposable
database. Each run appends revisions. The demo adds two disposable contributor
credentials for a cross-project test. Run `npm run check` for types, unit tests
and isolated D1 cases.

Open http://localhost:8798 and enter OWNER_TOKEN from the ignored
`keys.private.json`. Try **Edit library** and **Import / export** to paste the
[example](examples/library.json) into a new installation.

To check the [owner interactions](docs/interactions.md) after the smoke test,
use `npm run check:ui`. It uses an installed Chromium or Google Chrome, or the
one from `npx playwright install chromium`; set `CHROMIUM_PATH` to choose
another. This test also publishes fictional revisions to the local demo.

## Edit, compare and publish

1. Pick an item or a profile. **Edit item** jumps to that record. Published
   identifiers stay stable in the form. Review grants before removing or
   reusing any project ID. Library changes do not change client credentials.
2. Try **Preview changes** with a project and a short sample task. Compare
   notes, full defaults, optional matches, ranking reasons and accessible
   items. Expand a title to inspect the text. Word counts cover notes and
   default bodies only. They are not token or cost estimates.
3. Inspect affected profiles, including inherited changes and new visibility.
   Select a profile to inspect its actual result. Confirm new connections with
   the project's own client and its expected ID, repository alias and a known
   item. Preview cannot confirm the installed client or its grants.
4. Review the changed fields and confirm **Publish revision**. Publication
   requires the revision you started from. If another edit wins, inspect the
   newer changes, choose the version to keep for conflicts and combine the
   draft. Unrelated field edits survive. Each item's delivery settings are
   compared together, so concurrent edits to different assignments can combine.
   Review again before publishing.

The editor keeps your draft in memory. Closing it, locking or reloading can
discard work. Download the draft to keep a private copy. History lets you
inspect a revision, export it, restore an individual record into the draft,
or stage a complete rollback. Publishing adds a revision. Removing an item
from the form or history also clears its profile assignments. After a selective
restore or conflict, check assignments and references. If an item is missing,
restore it from history or clear its assignment in the affected profile.

### Maintain a small library

Give a profile a short default, keep detail in optional items and point to
one working local example with a focused check. A preference can record
an owner's decision, scope, exceptions and date. Keep suggestions distinct
from actual rulings. Never put owner-only information into a shared profile.

The preview flags duplicate titles, repeated passages, items outside all
profiles and explicit `[[item-id]]` references that a recipient cannot open.
Use a standalone line such as `Review by 2027-06-01` for a dated choice.
The first 100 notices are advisory. Confirm them in context, especially
when separate profiles intentionally use the same terminology. Nothing
expires, runs or publishes automatically. When a model changes, look at
corrections and [compare matched tasks](docs/evaluation.md), including the
effect of removing an item. Local comparison results stay outside the Worker.

## Self-host

1. Use a clean production checkout, run `npm ci` and `npm run setup` once.
   Keep the generated files private. Never reuse development credentials.
2. Run `npx wrangler login`, then `npx wrangler d1 create core7way --no-update-config`.
   Copy `wrangler.jsonc` to `wrangler.local.jsonc`. Replace the placeholder
   database_id and set your Worker name and account_id in the copy.
3. Set up the tables and publish the Worker with secrets.

```sh
npx wrangler d1 execute DB --remote -c wrangler.local.jsonc --file schema.sql
npx wrangler deploy -c wrangler.local.jsonc --secrets-file keys.private.json
```

4. Open the returned HTTPS URL. Enter your owner token, choose **Edit library**
   and paste [the example](examples/library.json) or your own library. The
   dashboard holds the token in memory until you lock it or reload.

OWNER_TOKEN controls the whole library including history and feedback. READERS is a JSON
string containing a map from profile ID to a distinct random token. Setup
generates one wildcard reader (`*`) for a single trusted operator. Before
sharing access, replace that entry with project-specific entries. Use 32 random
bytes encoded as hex per token. Redeploy the secrets file to apply changes
and rotate or revoke access. A reader can retrieve **every** item its profile
inherits. Keep profile IDs stable and retire tokens before reusing IDs.
Never store credentials in the library. The HTTPS endpoint is publicly
reachable. The static dashboard shell is public and all data requests require
authentication.

### Upgrade an existing instance

Back up the current library and private configuration. Add `CONTRIBUTORS`
to `secrets.required` in your private Wrangler configuration. Add a
`"CONTRIBUTORS": "{}"` entry to your production secrets file, preserving the
existing owner and reader values. Run the two commands in step 3 in order.
The schema adds tables and indexes alongside existing revisions. It can be
applied more than once. Old reader credentials keep their two read-only tools.
For rollback redeploy the previous Worker and restore clients to their
previous reader credentials. Keep the added tables and revision history.

### Upgrade the editor and discovery

No D1 migration or grant changes are needed from version 0.2. Deploy the
new Worker and dashboard together. Check summaries before switching since
discovery now uses metadata. Existing format-1 snapshots work as stored.
Before downgrading to an older Worker, republish a compatible revision
without `onDemand`. An old reader ignores the override and loads inherited
defaults again. Its publisher rejects the new field. Keep backups private.

### Enable project feedback

By default `npm run setup` creates an empty contributor map. For each project
you want to enable, generate a **new** random token using the same method as
for readers. Set `CONTRIBUTORS` to a JSON string mapping exact profile IDs
to those tokens. A contributor can read its project and submit observations
only for that project. Wildcards and shared credentials cannot grant write
access. Redeploy the secrets file, switch the selected clients to their new
credentials and reconnect them. Keep the original readers for read-only use.
To disable contributions, remove the corresponding grant and redeploy.
Retire grants and withdraw outstanding questions before reusing a profile ID.

## Agent access

Configure Streamable HTTP at `https://YOUR-WORKER/mcp` with an
`Authorization: Bearer READER_TOKEN` header, substituting a project contributor
token for participating clients. For clients limited to stdio,
run `node scripts/stdio.mjs /absolute/path/client.private.json` with a
private file containing just `{"url":"https://YOUR-WORKER/mcp","token":"READER_TOKEN"}`.
The bridge reads the file for each request and keeps no offline cache. To move
the endpoint or rotate a token, replace the file atomically with a private copy
containing both new values. Reconnect after changing roles so the client can
refresh its tool list. Older bridges need a restart to pick up any change.

- Call `context` with `{"project":"example/workshop","task":"equipment lending"}`.
  The project can also be an ID or a GitHub HTTPS or SSH remote. Send a short
  description, avoiding confidential task details. The response includes inherited
  notes, always-loaded items and up to three task matches. A blank or
  omitted task browses the first ten optional entries. An unrelated task can
  return zero matches. A named item remains available through `get` even if it
  did not rank.
- Call `get` with `{"project":"workshop","id":"equipment-loans","revision":1}`,
  using the returned revision. Refresh context when the library changes.
- The same JSON inputs work at POST `/api/context` and POST `/api/get`.
  Owner endpoints are GET and PUT `/admin/library` with a `{revision,library}`
  envelope and GET `/admin/history`. Use `?revision=N` to read prior versions.

### Owner preview API

POST `/admin/preview` with the same `{revision, library}` envelope as a publish
and optional `project` (a stable profile ID) and `task`. Use revision zero on an
empty instance. The selected profile may exist on only one side. The response
includes `before`, `after`, counts per affected profile and maintenance notices.
The two views give notes, default and optional IDs, word counts, source
profiles and suggested items with scores. Use `normalize: true` to also
receive the validated library on JSON import. A stale base returns 409.
This owner-only operation writes nothing, does not retain tasks, and does
not fetch contributor questions. The client applies the same limits as
publication. The agent tool set is unchanged.

## Learn from other projects

1. **Report an exception.** A contributor can call MCP `feedback` or POST
   `/api/feedback` after a correction, conflict or reusable discovery. Include
   the revision actually used and a concrete observed result. Omit `item` for
   a general gap. The token identifies the project. For example, send

   ```json
   {
     "revision": 1,
     "item": "equipment-loans",
     "kind": "gap",
     "lesson": "Specify which date determines a late return.",
     "evidence": "Two operators got different results for a midnight return."
   }
   ```

   Use one short sentence each for `lesson` and `evidence` (8–400 characters).
   Share an abstract observation only. Keep task text, names, secrets, customer
   data, links, paths, code and logs local. The service rejects common paste
   mistakes but cannot sanitize a report for you. It records no usage history.
   An identical retry at the same revision returns the original receipt ID.
   If publication races a submission, retry the same payload. Reports preserve
   the revision seen and the one current on receipt. A referenced item must
   be visible to the project at both revisions.

2. **Review privately.** Open **Feedback** in the owner dashboard. Treat
   everything a contributor sends as untrusted text. Reports stay out of the
   library, its exports and other projects. Close a local or duplicate issue,
   or write a general improvement using **Edit guidance**. Publishing uses
   the existing owner review and revision check. **Link revision** records
   the published change separately. Choose a later revision where an item
   was added or changed, or leave the item blank for a change to the project's
   notes, visible items or defaults. A no-op or reversion to the original text
   cannot count. Reopen a decision before follow-ups, or withdraw unanswered
   requests first. **Remove text** clears the observation and evidence from
   the live inbox, retaining the receipt and counts. Provider backups may
   retain earlier data. Rotate an exposed secret immediately.

3. **Ask for evidence.** Use **Ask a project** for a new question or **Ask
   another project** on an addressed report to check the exact edited item
   elsewhere. Write a new, non-sensitive question. A contributor sees up to
   two matching `questions` with the full item in `context` defaults or `get`.
   Each has an opaque `id`, `item`, `prompt` and `expires` in Unix seconds.
   Project names and the original observation stay private. Questions last
   14 days and appear only while the project receives the same item content.
   Moving a default to on-demand delivery keeps the question active and
   shifts delivery to `get`. Local omission tests never earn confirmation of
   an item edit. No polling or scheduled job is needed.

4. **Measure outcomes.** Answer only after trying the guidance. Use the same
   feedback operation with `question` set to the question ID, the requested
   `item`, and kind `worked`, `friction` or `inconclusive`. A question accepts
   one answer. Friction returns to the inbox alongside `gap`, `conflict`
   and `suggestion`. Positive and inconclusive replies are filed separately.
   The dashboard shows all-time inflow and backlog by project, answers out
   of requests, and explicit reports of success out of definite answers to
   linked cross-project follow-ups. A project can confirm a given item at a
   published revision once, even if several observations led to that change.
   Unanswered and inconclusive checks are shown separately.
   Reading an item does not show whether it helped.

Each project may have ten outstanding questions and twenty open unsolicited
reports. The service accepts up to twenty unsolicited reports per rolling
24 hours per project. Requested answers are exempt. Keep observations local
when unavailable or limited. Do not automatically upload old notes.

The owner API serves GET `/admin/feedback/count` and GET `/admin/feedback`
with `view=open|addressed|closed|noted|questions` and a zero-based `offset`
(20 entries per page). PUT `/admin/feedback` takes the report `id`, its
current `version` and `action` of `close`, `reopen`, `redact` or `address`.
For `address` supply the published `revision` and optional `item`. PUT
`/admin/questions` takes `project`, `item`, current `revision`, `prompt`
(8–300 characters) and optional `source` report ID. PUT
`/admin/questions/withdraw` takes the question `id`.

## Library contract

A profile inherits one parent. From root to leaf, each profile adds
`include` and `always`, optionally clears automatic loading with `onDemand`,
then removes `exclude`. Notes accumulate. `onDemand` alone grants no access.
A profile cannot set both `always` and `onDemand` for the same item.
For example a child with `"onDemand": ["handbook"]` can still fetch its
parent's default handbook without receiving it on every task. A later
descendant can restore automatic delivery with `always`.
Keep always-loaded material short. Supported item kinds are guide, preference,
skill, pattern, reference and evaluation. Markdown is plain text. Package
supporting material as separate entries. The library is limited to 500 items,
300 profiles and a 1.5 MB request. Each revision stores a complete snapshot.

Task discovery scores whole terms in IDs and titles twice as highly as terms
in summaries, preferring exact IDs and titles. It accepts two-letter terms,
ignores common English words and handles simple English plurals. Ties use ID
order. Include relevant terms directly in the summary. Body text, field
names, kinds and hidden items do not contribute. Use the dashboard filter for
full-text browsing.

This release has no automatic code execution, two-way sync or native OS Plugin.
For a governed host, retain the reviewed revision and apply the host's own
access, review and activation rules. Treat retrieved text as advisory material.
Keep feedback submission a separately authorized action. A building or training
agent can propose improvements using evidence its host permits it to share.
The host decides what can leave its boundary. Keep owner credentials out of
project agents.

Apache-2.0. See [LICENSE](LICENSE).
