# Core7 Way

Keep this project usable on its own. Deployment settings, credentials, library
exports and project feedback belong outside the repository. Use fictional data
in examples and tests.

If a Core7 Way connection is available, call `context` for `core7way` with a
brief, non-sensitive task. Read relevant items with `get` at that revision.
Refresh context if the revision changes. Work from this repository when offline.

Run `npm run check` and `npx wrangler types --check`. For Worker, D1 or MCP
changes, also follow the local demo and smoke test in [README.md](README.md)
using a disposable local database. The smoke test writes data.

For a working example, follow project inheritance in `src/library.ts` through
`src/preview.ts` and `test/preview.test.mjs`. Run `node --test test/library.test.mjs
test/preview.test.mjs` for that path. After dashboard changes, use the disposable
demo and run `npm run check:ui` as described in the README.
