import { setupFeedback } from "./feedback.js";

const el = (id) => document.getElementById(id);
let key = "",
  snapshot,
  editingReport;
async function request(path = "library", data) {
  el("error").textContent = "";
  const r = await fetch("/admin/" + path, {
    method: data ? "PUT" : "GET",
    headers: {
      Authorization: "Bearer " + key,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(data),
  });
  if (!r.ok) throw Error(await r.text());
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
  return items.filter((i) => !chain.length || active.has(i.id));
}
function render() {
  const { items } = snapshot.library;
  const list = el("list");
  list.replaceChildren();
  const rows = itemsFor(el("profiles").value).filter((i) =>
    JSON.stringify(i).toLowerCase().includes(el("search").value.toLowerCase()),
  );
  function select(item, btn) {
    for (const b of list.children) b.classList.toggle("selected", b === btn);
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
  await open();
});
el("lock").onclick = () => location.reload();
el("profiles").onchange = el("search").oninput = render;
async function edit(report) {
  editingReport = report;
  const versions = await request("history");
  el("history").replaceChildren(
    ...versions.map(
      (v) => new Option(v.revision + " · " + v.created + " UTC", v.revision),
    ),
  );
  el("json").value = JSON.stringify(snapshot.library, null, 2);
  show("editor");
  if (report?.item) {
    const editor = el("json");
    const marker = '"id": ' + JSON.stringify(report.item);
    const start = editor.value.indexOf(
      marker,
      editor.value.indexOf('"items":'),
    );
    if (start >= 0) {
      editor.focus();
      editor.setSelectionRange(start, start + marker.length);
    }
  }
}
const inbox = setupFeedback({ request, action, show, load, edit, itemsFor });
el("library-open").onclick = action(open);
el("edit").onclick = action(() => edit());
el("history").onchange = action(async () => {
  el("json").value = JSON.stringify(
    (await request("library?revision=" + el("history").value)).library,
    null,
    2,
  );
});
el("cancel").onclick = () => show(editingReport ? "feedback" : "workspace");
el("save").onclick = action(async () => {
  await request("library", {
    revision: snapshot.revision,
    library: JSON.parse(el("json").value),
  });
  if (editingReport) await inbox.afterPublish(editingReport);
  else await open();
});
el("export").onclick = () => {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(
    new Blob([JSON.stringify(snapshot.library, null, 2)], {
      type: "application/json",
    }),
  );
  a.download = "library-" + snapshot.revision + ".private.json";
  a.click();
  URL.revokeObjectURL(a.href);
};
