import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";

test(
  "a running bridge follows a replaced client file and fails closed",
  { timeout: 10000 },
  async (t) => {
    const dir = mkdtempSync(join(tmpdir(), "way-"));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    const file = join(dir, "client.json");
    function replace(url, token) {
      writeFileSync(file + ".new", JSON.stringify({ url, token }), {
        mode: 0o600,
      });
      renameSync(file + ".new", file);
    }
    replace("https://one.example/mcp", "first");
    const bridge = new URL("../scripts/stdio.mjs", import.meta.url);
    // Run the real line protocol without contacting a remote service.
    const child = spawn(process.execPath, [
      "--input-type=module",
      "-e",
      `
    globalThis.fetch = async (url, init) => Response.json({
      url, authorization: init.headers.Authorization, redirect: init.redirect
    });
    await import(process.argv[1]);
  `,
      bridge.href,
      file,
    ]);
    t.after(() => child.kill());
    const lines = createInterface({ input: child.stdout })[
      Symbol.asyncIterator
    ]();
    async function request(id) {
      child.stdin.write(
        JSON.stringify({ jsonrpc: "2.0", method: "tools/list", id }) + "\n",
      );
      return JSON.parse((await lines.next()).value);
    }
    assert.deepEqual(await request(1), {
      url: "https://one.example/mcp",
      authorization: "Bearer first",
      redirect: "error",
    });
    replace("https://two.example/mcp", "second");
    assert.deepEqual(await request(2), {
      url: "https://two.example/mcp",
      authorization: "Bearer second",
      redirect: "error",
    });
    replace("http://two.example/mcp", "third");
    assert.equal((await request(3)).error.code, -32603);
    rmSync(file);
    assert.equal((await request(4)).error.code, -32603);
    replace("https://two.example/mcp", "fourth");
    assert.equal((await request(5)).authorization, "Bearer fourth");
    child.stdin.end();
  },
);
