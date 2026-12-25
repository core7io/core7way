import { picker } from "./picker.js";
import { setupEditor, download } from "./editor.js";
import { setupFeedback } from "./feedback.js";

const el = (id) => document.getElementById(id);
let key = "",
  snapshot,
  selected;
async function request(path = "library", data, method = data ? "PUT" : "GET") {
  el("error").textContent = "";
  const r = await fetch("/admin/" + path, {
    method,
    headers: {
      Authorization: "Bearer " + key,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(data),
  });
  if (!r.ok) {
    const body = await r.text();
    let message = body;
    try {
      const { error } = JSON.parse(body);
      message = Array.isArray(error)
        ? error
            .map((issue) =>
              [issue.path.join("."), issue.message].filter(Boolean).join(" · "),
            )
            .join("\n")
        : error || body;
    } catch {}
    throw Object.assign(Error(message), { status: r.status });
  }
  return r.json();
}
function action(fn) {
  return async (e) => {
    e.preventDefault();
    const alert =
      document.querySelector('dialog[open] [role="alert"]') ?? el("error");
    alert.textContent = "";
    try {
      await fn();
    } catch (err) {
      const output =
        document.querySelector('dialog[open] [role="alert"]') ?? el("error");
      output.textContent = err.message;
      el("notice").textContent = "";
      output.scrollIntoView({ block: "nearest" });
    }
  };
}
function show(id) {
  el("error").textContent = "";
  for (const name of ["login", "workspace", "editor", "feedback"])
    el(name).hidden = id !== name;
}
async function load() {
  snapshot = await request();
  el("version").textContent = "Revision " + snapshot.revision;
  el("profiles").replaceChildren(
    new Option("All items", ""),
    ...snapshot.library.profiles.map((p) => new Option(p.id, p.id)),
  );
  el("lock").hidden = false;
  return snapshot;
}
async function open() {
  await load();
  show("workspace");
  render();
  const badge = el("feedback-open");
  badge.textContent = "Feedback";
  try {
    const { count } = await request("feedback/count");
    if (count) badge.textContent = "Feedback (" + count + ")";
  } catch {
    // A feedback outage should never block access to the library.
  }
}
function itemsFor(project) {
  const { profiles, items } = snapshot.library;
  const chain = [];
  for (
    let p = profiles.find((x) => x.id === project);
    p;
    p = profiles.find((x) => x.id === p.parent)
  )
    chain.unshift(p);
  const active = new Set();
  for (const p of chain) {
    for (const id of [...p.include, ...p.always]) active.add(id);
    for (const id of p.exclude) active.delete(id);
  }
  return items.filter((i) => !project || active.has(i.id));
}
function render() {
  const { items } = snapshot.library;
  const list = el("list");
  list.replaceChildren();
  const rows = itemsFor(el("profiles").value).filter((i) =>
    JSON.stringify(i).toLowerCase().includes(el("search").value.toLowerCase()),
  );
  function select(item, btn) {
    for (const b of list.children) {
      b.classList.toggle("selected", b === btn);
      if (b === btn) b.setAttribute("aria-current", "true");
      else b.removeAttribute("aria-current");
    }
    selected = item;
    el("edit-item").hidden = !item;
    el("kind").textContent = item?.kind.toUpperCase() ?? "PROFILE";
    el("title").textContent =
      item?.title ??
      (items.length ? "No matching guidance" : "Your library is empty");
    el("summary").textContent =
      item?.summary ??
      (items.length
        ? "Try another filter."
        : "Choose Edit library to add profiles and items.");
    el("body").textContent = item?.body ?? "";
  }
  if (!rows.length) list.textContent = "No matching items.";
  for (const item of rows) {
    const btn = document.createElement("button");
    btn.textContent = item.title;
    btn.onclick = () => select(item, btn);
    list.append(btn);
  }
  select(rows[0], list.firstChild);
}
el("login").onsubmit = action(async () => {
  key = el("token").value.trim();
  el("token").value = "";
  const login = el("login").querySelector("button");
  login.disabled = true;
  login.textContent = "Opening…";
  try {
    await open();
  } finally {
    login.disabled = false;
    login.textContent = "Open library";
  }
});
el("lock").onclick = () => location.reload();
el("profiles").onchange = render;
picker(el("search"), el("list"), render);
const startEdit = setupEditor({
  request,
  action,
  show,
  done: async (report) => {
    await open();
    if (report) await inbox.afterPublish(report);
  },
  cancel: (report) => show(report ? "feedback" : "workspace"),
});
function edit(report, id) {
  startEdit(snapshot, report, el("profiles").value, id);
}
const inbox = setupFeedback({ request, action, show, load, edit, itemsFor });
el("library-open").onclick = action(open);
el("edit").onclick = action(() => edit());
el("edit-item").onclick = action(() => edit(undefined, selected.id));
el("export").onclick = () =>
  download(snapshot.library, "library-" + snapshot.revision);
