import { delivery, setDelivery } from "./draft.js";

export function node(tag, text, cls) {
  const el = document.createElement(tag);
  if (text !== undefined) el.textContent = text;
  if (cls) el.className = cls;
  return el;
}
export function button(text, onClick, cls) {
  const b = node("button", text, cls);
  b.type = "button";
  b.onclick = onClick;
  return b;
}
function options(select, choices) {
  for (const [value, title] of choices) select.add(new Option(title, value));
}
function disclosure(title, rest) {
  const d = node("details");
  d.append(node("summary", title), rest);
  return d;
}

export function fields(panel, group, record, library, edited, remove) {
  panel.replaceChildren();
  if (!record) {
    panel.append(
      node("h2", "Nothing selected"),
      node("p", "Choose an entry or create one to get started."),
    );
    return;
  }
  const head = node("div", undefined, "line");
  head.append(node("small", record.id), button("Remove", remove, "danger"));
  panel.append(head);
  function field(key, title, type, { choices = [], limit, placeholder } = {}) {
    const label = node("label", title);
    const input = node(type);
    if (type === "select") options(input, choices);
    else if (limit) input.maxLength = limit;
    if (placeholder) input.placeholder = placeholder;
    input.value = record[key] ?? "";
    input.id = "field-" + key;
    // Only write back a field on edit. Browsers normalize line endings.
    input.oninput = () => {
      if (!input.value && ["repo", "parent"].includes(key)) delete record[key];
      else record[key] = input.value;
      edited(key);
    };
    label.append(input);
    panel.append(label);
    return input;
  }
  if (group === "items") {
    field("title", "Title", "input", { limit: 160 });
    const kinds = [
      "guide",
      "preference",
      "skill",
      "pattern",
      "reference",
      "evaluation",
    ];
    field("kind", "Kind", "select", {
      choices: kinds.map((k) => [k, k[0].toUpperCase() + k.slice(1)]),
    });
    field("summary", "Summary for discovery", "textarea", {
      limit: 600,
      placeholder: "When should an agent use this?",
    });
    field("body", "Guidance", "textarea", {
      limit: 120000,
      placeholder: "Write the guidance in Markdown.",
    });
    panel.append(
      node(
        "p",
        "Link another item with [[item-id]]. A line like “Review by 2027-06-01” sets a reminder in the owner preview.",
        "hint",
      ),
    );
    return;
  }
  const parents = library.profiles
    .filter((x) => x !== record)
    .map((p) => [p.id, p.id]);
  if (record.parent && !parents.some(([id]) => record.parent === id))
    parents.push([record.parent, record.parent + " (missing)"]);
  field("parent", "Parent profile", "select", {
    choices: [["", "No parent"], ...parents],
  });
  field("repo", "Repository alias", "input", {
    placeholder: "owner/repository",
  });
  field("notes", "Notes sent with each task", "textarea", { limit: 8000 });
  panel.append(
    node("h3", "Item delivery"),
    node(
      "p",
      "Include grants access. Always also sends the full item. On demand keeps an existing grant and stops automatic loading. Exclude removes access.",
      "hint",
    ),
  );
  const choices = [
    ["", "Inherit"],
    ["include", "Include"],
    ["always", "Always"],
    ["onDemand", "On demand"],
    ["exclude", "Exclude"],
  ];
  const missing = new Set(delivery.flatMap((key) => record[key] ?? []));
  for (const item of library.items) missing.delete(item.id);
  const entries = [
    ...[...missing].map((id) => ({ id, title: id + " (missing)" })),
    ...library.items,
  ];
  for (const item of entries) {
    const row = node("label", undefined, "delivery");
    const name = node("span", item.title || item.id);
    name.append(node("code", item.id));
    const select = node("select");
    const value =
      delivery.filter((key) => record[key]?.includes(item.id)).at(-1) ?? "";
    const absent = missing.has(item.id);
    options(
      select,
      absent
        ? [
            [value, "Missing item"],
            ["", "Clear assignment"],
          ]
        : choices,
    );
    select.value = value;
    select.onchange = () => {
      setDelivery(record, item.id, select.value);
      if (absent) row.remove();
      edited();
    };
    row.append(name, select);
    panel.append(row);
  }
}

export function diff(row, labels = ["Published", "Draft"]) {
  const kind = row.group === "profiles" ? "Profile" : "Item";
  const state = !row.from ? "Added" : !row.to ? "Removed" : "Changed";
  const block = node("div");
  for (const key of row.fields) {
    const pair = node("div", undefined, "pair");
    for (const [i, record] of [row.from, row.to].entries()) {
      const value = record?.[key];
      const column = node("div");
      column.append(
        node("small", labels[i]),
        node(
          "pre",
          Array.isArray(value) ? value.join(", ") || "—" : value || "—",
        ),
      );
      pair.append(column);
    }
    block.append(node("h4", key), pair);
  }
  return disclosure(state + " · " + kind + " · " + row.id, block);
}

function version(side, label, library) {
  const column = node("article");
  column.append(node("small", label));
  if (!side) {
    column.append(node("p", "Profile absent in this version."));
    return column;
  }
  const total = side.noteWords + side.defaultWords;
  column.append(
    node("h2", total.toLocaleString() + " words"),
    node(
      "p",
      side.defaultWords + " from defaults · " + side.noteWords + " from notes",
      "hint",
    ),
  );
  const text = new Map(library.items.map((i) => [i.id, i.body.trim()]));
  if (side.notes.length)
    column.append(
      disclosure("Project notes", node("pre", side.notes.join("\n\n"))),
    );
  function item(entry, index) {
    const block = node("div");
    block.append(
      node("code", entry.id),
      node("p", entry.words + " words · Set by " + entry.source, "hint"),
    );
    if (entry.summary) block.append(node("p", entry.summary));
    block.append(node("pre", text.get(entry.id)));
    const row = disclosure((index ? index + ". " : "") + entry.title, block);
    if (entry.reason)
      row.firstChild.append(
        node("span", entry.reason + " · " + entry.score + " points", "reason"),
      );
    return row;
  }
  column.append(node("h3", "Always loaded"));
  for (const entry of side.defaults) column.append(item(entry));
  if (!side.defaults.length) column.append(node("p", "No default items."));
  column.append(node("h3", "Suggestions"));
  if (!side.matches.length)
    column.append(node("p", "No suggestions for this task."));
  side.matches.forEach((entry, i) => column.append(item(entry, i + 1)));
  const list = node("div");
  for (const entry of side.available) list.append(item(entry));
  column.append(
    disclosure("All on-demand items · " + side.available.length, list),
  );
  return column;
}

function description(row) {
  const parts = [];
  if (row.state !== "changed") parts.push(row.state);
  for (const [key, name] of [
    ["gained", "newly visible"],
    ["lost", "hidden"],
    ["loaded", "new defaults"],
    ["demoted", "now optional"],
    ["changed", "edited"],
  ])
    if (row[key])
      parts.push(
        row[key] +
          " " +
          (row[key] === 1 && key === "loaded" ? "new default" : name),
      );
  if (row.notes) parts.push("notes");
  if (row.repo) parts.push("alias");
  return parts.join(" · ");
}

export function renderPreview(result, base, draft, pick, jump, edits) {
  const el = (id) => document.getElementById(id);
  const pair = node("div", undefined, "pair");
  pair.append(
    version(result.before, "Current · " + base.revision, base.library),
    version(result.after, "Draft", draft),
  );
  const comparison = el("comparison");
  comparison.replaceChildren();
  if (result.before && result.after) {
    const { before, after } = result;
    const count = (view) => view.noteWords + view.defaultWords;
    const delta = count(after) - count(before);
    const overview = node("div", undefined, "overview");
    const summary = node("div");
    summary.append(
      node(
        "strong",
        count(before).toLocaleString() +
          " → " +
          count(after).toLocaleString() +
          " words",
      ),
      node(
        "span",
        delta === 0
          ? "No size change"
          : Math.abs(delta).toLocaleString() + (delta < 0 ? " fewer" : " more"),
      ),
    );
    const audience = node("div");
    const gained = result.affected.filter((row) => row.gained).length;
    const impact = button("See impact", () =>
      el("impact").scrollIntoView({ block: "start" }),
    );
    audience.append(
      node(
        "span",
        gained
          ? gained +
              (gained === 1 ? " profile gains access" : " profiles gain access")
          : "No new access",
      ),
      impact,
    );
    overview.append(summary, audience);
    comparison.append(overview);
  }
  comparison.append(
    result.project ? pair : node("p", "No project profiles yet."),
  );
  const impact = el("impact");
  impact.replaceChildren(
    node("h2", "Affected profiles · " + result.affected.length),
  );
  if (!result.affected.length)
    impact.append(
      node("p", "No changes to effective guidance or repository aliases."),
    );
  for (const row of result.affected) {
    const select = button(row.id, () => pick(row.id), "impact-row");
    select.append(node("span", description(row)));
    impact.append(select);
  }
  const maintenance = el("maintenance");
  maintenance.replaceChildren(
    node(
      "h2",
      "Maintenance · " +
        result.issues.length +
        (result.issues.length === 100 ? "+" : ""),
    ),
  );
  if (!result.issues.length)
    maintenance.append(
      node(
        "p",
        "No duplicate passages, overdue items or unavailable references found.",
      ),
    );
  for (const issue of result.issues) {
    const link = button(issue.id, () => jump(issue.id), "impact-row");
    link.append(node("span", issue.message));
    maintenance.append(link);
  }
  el("changes").replaceChildren(
    node("h2", "Draft changes · " + edits.length),
    ...edits.map((row) => diff(row)),
  );
}
