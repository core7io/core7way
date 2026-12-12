import { randomBytes } from "node:crypto";
import { writeFileSync } from "node:fs";
const token = () => randomBytes(32).toString("hex");
const keys = {
  OWNER_TOKEN: token(),
  READERS: JSON.stringify({ "*": token() }),
  CONTRIBUTORS: JSON.stringify(
    process.argv.includes("--demo")
      ? { workshop: token(), studio: token() }
      : {},
  ),
};
writeFileSync("keys.private.json", JSON.stringify(keys, null, 2), {
  flag: "wx",
  mode: 0o600,
});
writeFileSync(
  ".dev.vars",
  Object.entries(keys)
    .map(([k, v]) => k + "='" + v + "'")
    .join("\n"),
  { flag: "wx", mode: 0o600 },
);
