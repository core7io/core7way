// This module is for the owner. Project clients receive only brief() or one item.
import { rank, resolve, type Library, type View } from "./library.ts";

type Item = Library["items"][number];
const words = (text: string) => text.match(/\S+/gu)?.length ?? 0;

function inventory(lib: Library) {
  return new Map(lib.items.map((item) => [item.id, words(item.body)]));
}
function describe(
  view: View | undefined,
  counts: Map<string, number>,
  task: string,
) {
  if (!view) return null;
  const entry = (item: Item) => ({
    id: item.id,
    title: item.title,
    words: counts.get(item.id)!,
    source: view.sources.get(item.id)!,
  });
  const defaults = view.items.filter((i) => view.always.has(i.id)).map(entry);
  return {
    notes: view.notes,
    noteWords: view.notes.reduce((n, text) => n + words(text), 0),
    defaults,
    defaultWords: defaults.reduce((n, i) => n + i.words, 0),
    matches: rank(view, task).map(({ item, score, reason }) => ({
      ...entry(item),
      summary: item.summary,
      score,
      reason,
    })),
    available: view.items.filter((i) => !view.always.has(i.id)).map(entry),
  };
}

// Explicit [[item-id]] links and review dates are optional authoring conventions.
// Advice never affects publication, ranking, or reader visibility.
function maintenance(lib: Library, views: Map<string, View>, today: string) {
  const issues: { id: string; message: string }[] = [];
  const flag = (id: string, message: string) => issues.push({ id, message });
  const seen = new Map<string, string>(),
    passages = new Map<string, string>();
  const audience = new Map<string, string[]>();
  for (const [project, view] of views) {
    for (const item of view.items) {
      const projects = audience.get(item.id) ?? [];
      projects.push(project);
      audience.set(item.id, projects);
    }
  }
  for (const item of lib.items) {
    const { id, body } = item;
    const projects = audience.get(id) ?? [];
    if (!projects.length) flag(id, "No profile receives this item.");
    const title = item.title.toLowerCase().replace(/\s+/g, " ");
    if (seen.has(title)) flag(id, "Same title as " + seen.get(title) + ".");
    else seen.set(title, id);
    const repeats = new Set<string>();
    for (const text of [body, ...body.split(/\n\s*\n/)]) {
      const normalized = text.trim().toLowerCase().replace(/\s+/g, " ");
      if (normalized.length < 100 && text !== body) continue;
      const first = passages.get(normalized);
      if (first && first !== id) repeats.add(first);
      else passages.set(normalized, id);
    }
    if (repeats.size)
      flag(id, "Text also appears in " + [...repeats].join(", ") + ".");
    const due = body.match(/^review by\s+(\d{4}-\d\d-\d\d)\s*$/im)?.[1];
    if (due && due <= today)
      flag(
        id,
        "Review due " + due + ". Confirm the current choice or revise it.",
      );
    const refs = new Set(
      Array.from(
        body.matchAll(/\[\[([a-z0-9][a-z0-9._-]{0,95})\]\]/g),
        (m) => m[1],
      ),
    );
    for (const ref of refs) {
      if (issues.length >= 100) break;
      const missing = projects.filter(
        (project) => !views.get(project)!.sources.has(ref),
      );
      if (!audience.has(ref) || missing.length)
        flag(
          id,
          "Reference " +
            ref +
            " unavailable" +
            (missing.length
              ? " in " +
                missing.slice(0, 3).join(", ") +
                (missing.length > 3
                  ? " and " + (missing.length - 3) + " more"
                  : "")
              : "") +
            ".",
        );
    }
  }
  return issues.slice(0, 100);
}

export function preview(
  current: Library,
  draft: Library,
  project: string | undefined,
  task: string,
  today = new Date().toISOString().slice(0, 10),
) {
  const beforeCounts = inventory(current),
    afterCounts = inventory(draft);
  const oldItems = new Map(
    current.items.map((item) => [item.id, JSON.stringify(item)]),
  );
  const edited = new Set(
    draft.items
      .filter(
        (item) =>
          oldItems.has(item.id) &&
          oldItems.get(item.id) !== JSON.stringify(item),
      )
      .map((item) => item.id),
  );
  const previous = new Map(current.profiles.map((p) => [p.id, p]));
  const proposed = new Map(draft.profiles.map((p) => [p.id, p]));
  const ids = new Set([...previous.keys(), ...proposed.keys()]);
  const views = new Map<string, View>();
  const affected = [];
  let before = null,
    after = null;
  for (const id of ids) {
    const original = resolve(current, id),
      next = resolve(draft, id);
    if (next) views.set(id, next);
    if (id === project) {
      before = describe(original, beforeCounts, task);
      after = describe(next, afterCounts, task);
    }
    let gained = 0,
      lost = 0,
      loaded = 0,
      demoted = 0,
      changed = 0;
    for (const item of next?.items ?? []) {
      if (!original?.sources.has(item.id)) gained++;
      else if (edited.has(item.id)) changed++;
      if (next!.always.has(item.id) && !original?.always.has(item.id)) loaded++;
    }
    for (const item of original?.items ?? []) {
      if (!next?.sources.has(item.id)) lost++;
      else if (original!.always.has(item.id) && !next.always.has(item.id))
        demoted++;
    }
    const notes =
      JSON.stringify(original?.notes ?? []) !==
      JSON.stringify(next?.notes ?? []);
    const repo = previous.get(id)?.repo !== proposed.get(id)?.repo;
    if (
      !original ||
      !next ||
      gained ||
      lost ||
      loaded ||
      demoted ||
      changed ||
      notes ||
      repo
    )
      affected.push({
        id,
        state: !original ? "added" : !next ? "removed" : "changed",
        gained,
        lost,
        loaded,
        demoted,
        changed,
        notes,
        repo,
      });
  }
  return {
    project,
    before,
    after,
    affected,
    issues: maintenance(draft, views, today),
  };
}
