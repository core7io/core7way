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
      for (const key of [...p.include, ...p.exclude, ...p.always])
        if (!ids.has(key)) issue("Unknown item " + key);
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
export function resolve(lib: Library, project: string) {
  const lookup = project
    .replace(/^(?:https:\/\/github.com\/|git@github.com:)/i, "")
    .replace(/\.git$/i, "")
    .toLowerCase();
  const profile = lib.profiles.find(
    (p) => p.id === project || p.repo?.toLowerCase() === lookup,
  );
  if (!profile) return;
  const chain = [profile];
  while (chain[0].parent)
    chain.unshift(lib.profiles.find((p) => p.id === chain[0].parent)!);
  const ids = new Set<string>(),
    always = new Set<string>();
  for (const p of chain) {
    p.include.forEach((i) => ids.add(i));
    p.always.forEach((i) => {
      ids.add(i);
      always.add(i);
    });
    p.exclude.forEach((i) => {
      ids.delete(i);
      always.delete(i);
    });
  }
  return {
    project: profile.id,
    notes: chain.map((p) => p.notes).filter(Boolean),
    always,
    items: lib.items.filter((i) => ids.has(i.id)),
  };
}
export function brief(
  view: NonNullable<ReturnType<typeof resolve>>,
  task: string,
) {
  const terms = new Set(task.toLowerCase().match(/[\p{L}\d-]{3,}/gu) ?? []);
  const ranked = view.items
    .filter((i) => !view.always.has(i.id))
    .map(({ body, ...meta }) => {
      const text = JSON.stringify(meta).toLowerCase();
      let score = 0;
      for (const t of terms)
        score += text.includes(t) ? 3 : body.toLowerCase().includes(t) ? 1 : 0;
      return { meta, score };
    })
    .filter((x) => !terms.size || x.score)
    .sort((a, b) => b.score - a.score);
  return {
    project: view.project,
    notes: view.notes,
    defaults: view.items.filter((i) => view.always.has(i.id)),
    matches: ranked.slice(0, 10).map((x) => x.meta),
  };
}
