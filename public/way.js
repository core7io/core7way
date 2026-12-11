const el = (id) => document.getElementById(id);
let key = "",
  snapshot;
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
    try {
      await fn();
    } catch (err) {
      el("error").textContent = err.message;
    }
  };
}
function show(id) {
  for (const name of ["login", "workspace", "editor"])
    el(name).hidden = id !== name;
}
async function open() {
  snapshot = await request();
  el("version").textContent = "Revision " + snapshot.revision;
  el("profiles").replaceChildren(
    new Option("All items", ""),
    ...snapshot.library.profiles.map((p) => new Option(p.id, p.id)),
  );
  el("lock").hidden = false;
  show("workspace");
  render();
}
function render() {
  const { profiles, items } = snapshot.library;
  const chain = [];
  for (
    let p = profiles.find((x) => x.id === el("profiles").value);
    p;
    p = profiles.find((x) => x.id === p.parent)
  )
    chain.unshift(p);
  const active = new Set();
  for (const p of chain) {
    for (const id of [...p.include, ...p.always]) active.add(id);
    for (const id of p.exclude) active.delete(id);
  }
  const list = el("list");
  list.replaceChildren();
  const rows = items.filter(
    (i) =>
      (!chain.length || active.has(i.id)) &&
      JSON.stringify(i)
        .toLowerCase()
        .includes(el("search").value.toLowerCase()),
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
el("edit").onclick = action(async () => {
  const versions = await request("history");
  el("history").replaceChildren(
    ...versions.map(
      (v) => new Option(v.revision + " · " + v.created + " UTC", v.revision),
    ),
  );
  el("json").value = JSON.stringify(snapshot.library, null, 2);
  show("editor");
});
el("history").onchange = action(async () => {
  el("json").value = JSON.stringify(
    (await request("library?revision=" + el("history").value)).library,
    null,
    2,
  );
});
el("cancel").onclick = () => show("workspace");
el("save").onclick = action(async () => {
  await request("library", {
    revision: snapshot.revision,
    library: JSON.parse(el("json").value),
  });
  await open();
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
