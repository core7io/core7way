// One stateless MCP request per input line. Keep credentials out of client configuration.
import { readFileSync } from "node:fs";
import { createInterface } from "node:readline";
createInterface({ input: process.stdin }).on("line", async (line) => {
  let message;
  try {
    message = JSON.parse(line);
    // A deployment move or credential rotation can replace this file mid-session.
    const { url, token } = JSON.parse(readFileSync(process.argv[2], "utf8"));
    if (
      new URL(url).protocol !== "https:" ||
      typeof token !== "string" ||
      !token
    )
      throw Error("Invalid client configuration");
    const r = await fetch(url, {
      method: "POST",
      redirect: "error",
      signal: AbortSignal.timeout(30000),
      headers: {
        Authorization: "Bearer " + token,
        "Content-Type": "application/json",
        Accept: "application/json, text/event-stream",
      },
      body: line,
    });
    if (!r.ok) throw Error("Request failed");
    if (message.id !== undefined) console.log(JSON.stringify(await r.json()));
  } catch {
    if (message?.id !== undefined)
      console.log(
        JSON.stringify({
          jsonrpc: "2.0",
          id: message.id,
          error: { code: -32603, message: "Way request failed" },
        }),
      );
  }
});
