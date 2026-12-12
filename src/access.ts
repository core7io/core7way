import { z } from "zod";
import { id } from "./library.ts";

const credential = z.string().regex(/^[a-zA-Z0-9_-]{32,}$/);
const grants = z.record(z.string(), z.unknown());

function tokens(raw: string) {
  try {
    return Object.entries(grants.parse(JSON.parse(raw))).filter(
      (entry): entry is [string, string] =>
        credential.safeParse(entry[1]).success,
    );
  } catch {
    return undefined;
  }
}

// An existing reader stays read-only even if its token was copied into
// CONTRIBUTORS. Ambiguous contributor tokens grant no additional access.
export function access(env: Env) {
  const readers = tokens(env.READERS);
  // Without a valid reader map we cannot rule out a reused reader token.
  if (!readers) return { readers: [], contributors: [] };
  const proposed = tokens(env.CONTRIBUTORS) ?? [];
  const reserved = new Set([env.OWNER_TOKEN, ...readers.map(([, t]) => t)]);
  const contributors = proposed.filter(
    ([project, value]) =>
      id.safeParse(project).success &&
      !reserved.has(value) &&
      proposed.filter(([, t]) => t === value).length === 1,
  );
  return { readers, contributors };
}

export function matches(value: string, token: string) {
  const encoder = new TextEncoder();
  const a = encoder.encode(value),
    b = encoder.encode(token);
  return a.length === b.length && crypto.subtle.timingSafeEqual(a, b);
}
