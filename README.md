# Core7 Way

Give coding agents a shared library without committing copies to every repository.
Run one Cloudflare Worker and D1 database in your own account. Connect directly
from an MCP client or use the HTTP API. No Core7 installation or model subscription
is required.

This early release serves one organization per deployment. One owner edits a
versioned JSON library in the dashboard. Readers receive guidance for an
assigned project. The service never runs Skill content.

## Try it locally

Use Node 24.22+ or 26 and npm. In a clean checkout run

```sh
npm ci
npm run setup
npx wrangler d1 execute core7way --local --file schema.sql
npm run dev -- --port 8798
```

Run `node test/smoke.mjs` in another terminal to publish the example to
the **local test database** and exercise MCP with a real client. Use a disposable
database. Each run appends a revision. Run `npm run check` for types and unit tests.

Open http://localhost:8798 and enter OWNER_TOKEN from the ignored
`keys.private.json`. Choose **Edit library** to change the JSON. Publishing
requires the revision you opened. Reopen before editing if another owner has
published. To roll back, select an older revision and publish it as a new one.
Export downloads the current library. Older revisions stay in D1.

## Self-host

1. Use a clean production checkout, run `npm ci` and `npm run setup` once.
   Keep the generated files private. Never reuse development credentials.
2. Run `npx wrangler login`, then `npx wrangler d1 create core7way --no-update-config`.
   Copy `wrangler.jsonc` to `wrangler.local.jsonc`. Replace the placeholder
   database_id and set your Worker name and account_id in the copy.
3. Set up the table and publish the Worker with secrets.

```sh
npx wrangler d1 execute DB --remote -c wrangler.local.jsonc --file schema.sql
npx wrangler deploy -c wrangler.local.jsonc --secrets-file keys.private.json
```

4. Open the returned HTTPS URL. Enter your owner token, choose **Edit library**
   and paste [the example](examples/library.json) or your own library. The
   dashboard holds the token in memory until you lock it or reload.

OWNER_TOKEN controls the whole library including history. READERS is a JSON
string containing a map from profile ID to a distinct random token. Setup
generates one wildcard reader (`*`) for a single trusted operator. Before
sharing access, replace that entry with project-specific entries. Use 32 random
bytes encoded as hex per token. Redeploy the secrets file to apply changes
and rotate or revoke access. A reader can retrieve **every** item its profile
inherits. Keep profile IDs stable and retire tokens before reusing IDs.
Never store credentials in the library. The HTTPS endpoint is publicly
reachable. The static dashboard shell is public and all data requests require
authentication.

## Agent access

Configure Streamable HTTP at `https://YOUR-WORKER/mcp` with an
`Authorization: Bearer READER_TOKEN` header. For clients limited to stdio,
run `node scripts/stdio.mjs /absolute/path/client.private.json` with a
private file containing just `{"url":"https://YOUR-WORKER/mcp","token":"READER_TOKEN"}`.
The bridge sends requests to the Worker and keeps no offline cache.

- Call `context` with `{"project":"example/workshop","task":"equipment lending"}`.
  The project can also be an ID or a GitHub HTTPS or SSH remote. Send a short
  description, avoiding confidential task details. The response includes inherited
  notes, always-loaded items and up to ten ranked matches.
- Call `get` with `{"project":"workshop","id":"equipment-loans","revision":1}`,
  using the returned revision. Refresh context when the library changes.
- The same JSON inputs work at POST `/api/context` and POST `/api/get`.
  Owner endpoints are GET and PUT `/admin/library` with a `{revision,library}`
  envelope and GET `/admin/history`. Use `?revision=N` to read prior versions.

## Library contract

A profile inherits one parent. From root to leaf, each profile adds
`include` and `always`, then removes `exclude`. Notes accumulate.
Keep always-loaded material short. Supported item kinds are guide, preference,
skill, pattern, reference and evaluation. Markdown is plain text. Package
supporting material as separate entries. The library is limited to 500 items,
300 profiles and a 1.5 MB request. Search ranks term matches in metadata and
body text. Each revision stores a complete snapshot.

This release has no automatic code execution, two-way sync or native OS Plugin.
For a governed host, use a read-only adapter, retain the reviewed revision and
apply the host's own access, review and activation rules. Treat retrieved text
as advisory material.

Apache-2.0. See [LICENSE](LICENSE).
