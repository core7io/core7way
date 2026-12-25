import { z } from "zod";

export const id = z.string().regex(/^[a-z0-9][a-z0-9._-]{0,95}$/);
const item = z.strictObject({
  id,
  kind: z.enum([
    "guide",
    "preference",
    "skill",
    "pattern",
    "reference",
    "evaluation",
  ]),
  title: z.string().trim().min(1).max(160),
  summary: z.string().trim().min(1).max(600),
  body: z.string().trim().min(1).max(120000),
});
const profile = z.strictObject({
  id,
  repo: z
    .string()
    .regex(/^[\w.-]+\/[\w.-]+$/)
    .optional(),
  parent: id.optional(),
  notes: z.string().max(8000).default(""),
  include: z.array(id).default([]),
  exclude: z.array(id).default([]),
  always: z.array(id).default([]),
  // Old snapshots are read as stored, without Zod supplying defaults.
  onDemand: z
    .array(id)
    .optional()
    .transform((ids) => (ids?.length ? ids : undefined)),
});
export const schema = z
  .strictObject({
    format: z.literal(1),
    profiles: z.array(profile).max(300),
    items: z.array(item).max(500),
  })
  .superRefine((lib, ctx) => {
    const issue = (message: string) =>
      ctx.addIssue({ code: "custom", message });
    const profiles = new Map(lib.profiles.map((p) => [p.id, p]));
    const ids = new Set(lib.items.map((i) => i.id));
    const repos = lib.profiles.flatMap((p) =>
      p.repo ? [p.repo.toLowerCase()] : [],
    );
    if (
      ids.size !== lib.items.length ||
      profiles.size !== lib.profiles.length ||
      new Set(repos).size !== repos.length
    )
      issue("Duplicate identifier or repository");
    for (const p of lib.profiles) {
      for (const key of [
        ...p.include,
        ...p.exclude,
        ...p.always,
        ...(p.onDemand ?? []),
      ])
        if (!ids.has(key)) issue("Unknown item " + key);
      const loading = new Set(p.always);
      if (p.onDemand?.some((key) => loading.has(key)))
        issue("Choose either always or on demand in " + p.id);
      if (p.parent && !profiles.has(p.parent))
        issue("Unknown parent " + p.parent);
      const seen = new Set();
      for (
        let node: typeof p | undefined = p;
        node;
        node = node.parent ? profiles.get(node.parent) : undefined
      ) {
        if (seen.has(node.id)) {
          issue("Inheritance cycle at " + p.id);
          break;
        }
        seen.add(node.id);
      }
    }
  });
export type Library = z.infer<typeof schema>;
type Entry = Library["items"][number];
type Profile = Library["profiles"][number];

export function resolve(lib: Library, project: string) {
  const lookup = project
    .replace(/^(?:https:\/\/github.com\/|git@github.com:)/i, "")
    .replace(/\.git$/i, "")
    .toLowerCase();
  const profile = lib.profiles.find(
    (p) => p.id === project || p.repo?.toLowerCase() === lookup,
  );
  if (!profile) return;
  const chain: Profile[] = [profile];
  while (chain[0].parent)
    chain.unshift(lib.profiles.find((p) => p.id === chain[0].parent)!);

  // An on-demand override can reduce delivery, never confer access.
  const sources = new Map<string, string>(),
    always = new Set<string>();
  for (const p of chain) {
    for (const key of p.include) if (!sources.has(key)) sources.set(key, p.id);
    for (const key of p.always) {
      sources.set(key, p.id);
      always.add(key);
    }
    for (const key of p.onDemand ?? [])
      if (always.delete(key)) sources.set(key, p.id);
    for (const key of p.exclude) {
      sources.delete(key);
      always.delete(key);
    }
  }
  return {
    project: profile.id,
    notes: chain.map((p) => p.notes).filter(Boolean),
    sources,
    always,
    items: lib.items.filter((i) => sources.has(i.id)),
  };
}

export type View = NonNullable<ReturnType<typeof resolve>>;
const common = new Set(
  (
    "a an and are as at be before by can could do does for from has have how if in into is it me my of on or our should that the their this to us we what when where which who why will with would you your " +
    "after all about also any been had its let more new only one read run so than these those up use was were not out please fix change make"
  ).split(" "),
);

function terms(text: string) {
  return new Set(
    (
      text
        .normalize("NFKC")
        .toLowerCase()
        .match(/[\p{L}\p{M}\p{N}]+/gu) ?? []
    )
      .filter((t) => t.length >= 2 && !common.has(t))
      .map((t) => (/^[a-z]{3,}[^siu]s$/.test(t) ? t.slice(0, -1) : t)),
  );
}

// Keep this owner-facing explanation out of the reader and MCP contracts.
export function rank(view: View, task: string) {
  const query = task.trim().toLowerCase();
  const requested = terms(query);
  const options = view.items.filter((i) => !view.always.has(i.id));
  // Omitting the task still supports browsing the existing catalog.
  if (!query)
    return options
      .slice(0, 10)
      .map((item) => ({ item, score: 0, reason: "Catalog order" }));
  const ids = new Set(
    query.match(/[a-z0-9][a-z0-9._-]*/g)?.map((t) => t.replace(/\.+$/, "")),
  );
  return options
    .map((item) => {
      const title = terms(item.id + " " + item.title),
        summary = terms(item.summary);
      const strong = [],
        related = [];
      for (const t of requested) {
        if (title.has(t)) strong.push(t);
        else if (summary.has(t)) related.push(t);
      }
      const exact =
        query === item.id || (/[._-]/.test(item.id) && ids.has(item.id));
      const fullTitle = query === item.title.toLowerCase();
      const score =
        (exact ? 1000 : fullTitle ? 500 : 0) +
        strong.length * 2 +
        related.length;
      const reason = [
        exact ? "Exact ID" : fullTitle ? "Exact title" : "",
        strong.length ? "Title or ID · " + strong.join(", ") : "",
        related.length ? "Summary · " + related.join(", ") : "",
      ]
        .filter(Boolean)
        .join(" / ");
      return { item, score, reason };
    })
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score || (a.item.id < b.item.id ? -1 : 1))
    .slice(0, 3);
}

function metadata({ body, ...meta }: Entry) {
  return meta;
}
export function brief(view: View, task: string) {
  return {
    project: view.project,
    notes: view.notes,
    defaults: view.items.filter((i) => view.always.has(i.id)),
    matches: rank(view, task).map((x) => metadata(x.item)),
  };
}
