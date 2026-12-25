import { picker } from "./picker.js";
import { changes, replace, reconcile, removeItem } from "./draft.js";
import { node, button, diff, fields, renderPreview } from "./editor-views.js";

const el = (id) => document.getElementById(id);
export function download(library, name) {
  const a = node("a");
  a.href = URL.createObjectURL(
    new Blob([JSON.stringify(library, null, 2)], { type: "application/json" }),
  );
  a.download = name + ".private.json";
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
function dialog(id) {
  const d = el(id);
  d.querySelector('[role="alert"]').textContent = "";
  d.showModal();
}
function chooseProject(ids, preferred) {
  const field = el("preview-project");
  field.replaceChildren(...[...ids].map((id) => new Option(id, id)));
  if (ids.has(preferred)) field.value = preferred;
}

export function setupEditor({ request, action, show, done, cancel }) {
  let base, draft, report, group, record, old, project, preview;
  let ticket = 0,
    historyTicket = 0,
    publishing = false;
  const edits = () => changes(base.library, draft);
  const dirty = () => !!draft && edits().length > 0;
  const invalidate = () => {
    ticket++;
    preview = null;
    el("save").disabled = true;
  };
  function page(section) {
    invalidate();

    for (const panel of ["writing", "preview", "conflict"])
      el(panel).hidden = section !== panel;
    for (const id of ["history-open", "json-open", "review"])
      el(id).hidden = section !== "writing";
    el("back-edit").hidden = el("save").hidden = section !== "preview";
    el("desk-title").textContent = {
      writing: "Edit library",
      preview: "Review draft",
      conflict: "Review newer changes",
    }[section];
    el("base-label").textContent = "DRAFT  /  BASE REVISION " + base.revision;
    if (section === "preview") el("preview-project").focus();
    if (section === "conflict")
      el("conflict-heading").scrollIntoView({ block: "center" });
  }
  function list() {
    const filter = el("draft-search").value.trim().toLowerCase();
    const entries = draft[group].filter((entry) =>
      JSON.stringify(entry).toLowerCase().includes(filter),
    );
    const buttons = entries.map((entry) => {
      const b = button(entry.title || entry.id, () => {
        select(entry);
        el("draft-list")
          .querySelector("[aria-current]")
          ?.focus({ preventScroll: true });
      });
      if (entry === record) b.setAttribute("aria-current", "true");
      if (entry.kind) b.append(node("code", entry.id));
      return b;
    });
    if (!buttons.length) buttons.push(node("p", "No matching entries."));
    const box = el("draft-list"),
      top = box.scrollTop;
    box.replaceChildren(...buttons);
    box.scrollTop = top;
  }
  function changed(key) {
    invalidate();
    if (key === "title") list();
    const count = edits().length;
    el("draft-status").textContent = count
      ? count +
        " changed " +
        (count === 1 ? "entry" : "entries") +
        " · Saved only in this tab"
      : "No unpublished changes";
  }
  function select(next) {
    el("error").textContent = "";
    record = next;
    if (group === "profiles" && record) project = record.id;
    list();
    fields(el("fields"), group, record, draft, changed, remove);
    changed();
  }
  function edit(nextGroup = group, id = record?.id) {
    page("writing");
    group = nextGroup;
    el("draft-search").value = "";
    el("items").setAttribute("aria-pressed", String(group === "items"));
    el("profiles-tab").setAttribute(
      "aria-pressed",
      String(group === "profiles"),
    );
    el("add").textContent = group === "items" ? "+ New item" : "+ New profile";
    select(draft[group].find((x) => x.id === id) ?? draft[group][0]);
    el("draft-list")
      .querySelector("[aria-current]")
      ?.scrollIntoView({ block: "nearest" });
  }
  function remove() {
    const id = record.id;
    if (group === "profiles" && draft.profiles.some((p) => p.parent === id)) {
      el("error").textContent =
        "Reassign the child profiles before removing " + id + ".";
      return;
    }
    const consequence =
      group === "items"
        ? "All profile assignments for it will also be removed."
        : "Check the client grants before reusing this ID.";
    if (!confirm("Remove " + id + " from the draft? " + consequence)) return;
    if (group === "items") removeItem(draft, id);
    else replace(draft, group, id);
    edit();
  }
  el("items").onclick = () => edit("items", null);
  el("profiles-tab").onclick = () => edit("profiles", project);
  picker(el("draft-search"), el("draft-list"), list);
  el("add").onclick = () => {
    el("identifier").value = "";
    el("new-title").textContent =
      group === "items" ? "New item" : "New profile";
    dialog("new-record");
    el("identifier").focus();
  };
  el("create").onsubmit = action(() => {
    const id = el("identifier").value;
    if (draft[group].some((row) => row.id === id))
      throw Error("That ID is already in use.");
    const row =
      group === "items"
        ? { id, kind: "guide", title: "", summary: "", body: "" }
        : { id, notes: "", include: [], exclude: [], always: [] };
    draft[group].push(row);
    el("new-record").close();
    edit(group, id);
    el(group === "items" ? "field-title" : "field-parent").focus();
  });
  for (const b of document.querySelectorAll("[data-close]"))
    b.onclick = () => b.closest("dialog").close();

  // Nothing is staged by simply viewing another revision.
  function historical() {
    const rows = changes(draft, old.library);
    el("historical").replaceChildren(
      ...rows.map((row) => {
        const d = diff(row, ["Draft", "Revision " + old.revision]);
        d.append(
          button(row.to ? "Restore this record" : "Remove from draft", () => {
            if (row.group === "items" && !row.to) removeItem(draft, row.id);
            else replace(draft, row.group, row.id, row.to);
            edit(row.group, row.id);
            historical();
          }),
        );
        return d;
      }),
    );
    if (!rows.length)
      el("historical").textContent = "This version matches your draft.";
  }
  async function readHistory() {
    const current = ++historyTicket;
    el("restore").disabled = el("old-export").disabled = true;
    el("historical").textContent = "Loading revision…";
    const loaded = await request("library?revision=" + el("history").value);
    if (current !== historyTicket || !el("versions").open) return;
    old = loaded;
    historical();
    el("restore").disabled = el("old-export").disabled = false;
  }
  el("history-open").onclick = action(async () => {
    const current = ++ticket;
    const versions = await request("history");
    if (current !== ticket) return;
    if (!versions.length)
      throw Error("Publish a first revision to start a history.");
    el("history").replaceChildren(
      ...versions.map(
        (v) =>
          new Option(
            "Revision " + v.revision + " · " + v.created + " UTC",
            v.revision,
          ),
      ),
    );
    dialog("versions");
    await readHistory();
  });
  el("history").onchange = action(readHistory);
  el("old-export").onclick = () =>
    download(old.library, "library-" + old.revision);
  el("restore").onclick = () => {
    if (
      !confirm("Replace your entire draft with revision " + old.revision + "?")
    )
      return;
    draft = structuredClone(old.library);
    el("versions").close();
    edit();
  };
  el("json-open").onclick = () => {
    el("json").value = JSON.stringify(draft, null, 2);
    dialog("exchange");
  };
  el("export-draft").onclick = el("download").onclick = () =>
    download(draft, "draft-from-" + base.revision);
  el("apply").onclick = action(async () => {
    const json = el("json").value;
    const library = JSON.parse(json);
    const current = ++ticket;
    const validate = (revision) =>
      request("preview", { revision, library, normalize: true }, "POST");
    let response, latest;
    try {
      response = await validate(base.revision);
    } catch (err) {
      if (err.status !== 409) throw err;
      // Keep the pasted text in the dialog until it validates. Reconcile
      // against the original base even when validation needs a newer one.
      latest = await request("library");
      response = await validate(latest.revision);
    }
    if (current !== ticket || !el("exchange").open) return;
    if (el("json").value !== json)
      throw Error("JSON changed while validating. Apply it again.");
    draft = response.library;
    el("exchange").close();
    if (latest) await recover(latest);
    else edit();
  });

  async function recover(snapshot) {
    const current = ++ticket;
    const latest = snapshot ?? (await request("library"));
    if (current !== ticket) return;
    // A previous attempt may have committed before its response was lost.
    // Compare the exact, normalized publication the server previewed.
    const submitted = preview?.library ?? draft;
    if (!changes(latest.library, submitted).length) {
      await finish();
      return;
    }
    page("conflict");
    const { combined, conflicts } = reconcile(
      base.library,
      submitted,
      latest.library,
    );
    el("conflict-heading").textContent =
      "Revision " + latest.revision + " is now current";
    el("updates").replaceChildren(
      ...changes(base.library, latest.library).map((row) =>
        diff(row, ["Original", "Latest"]),
      ),
    );
    const choices = conflicts.map((row) => {
      const label = node(
        "label",
        "Choose the version for " + row.id + " · " + row.fields.join(", "),
      );
      const s = node("select");
      s.add(new Option("Choose a version", ""));
      s.add(new Option("Latest published", "latest"));
      s.add(new Option("My draft", "draft"));
      label.append(s);
      const section = node("section");
      const versions = diff({ ...row, from: row.latest }, [
        "Latest published",
        "My draft",
      ]);
      versions.open = true;
      section.append(label, versions);
      return { s, label: section, row };
    });
    el("choices").replaceChildren(...choices.map((x) => x.label));
    el("resolve").onclick = action(() => {
      for (const { s, row } of choices) {
        if (!s.value) {
          s.focus();
          throw Error("Choose a version for " + row.id + ".");
        }
      }
      for (const { s, row } of choices)
        if (s.value === "draft") replace(combined, row.group, row.id, row.to);
      base = latest;
      draft = combined;
      edit();
    });
  }
  el("keep").onclick = () => edit();

  async function simulate() {
    invalidate();
    const current = ticket;
    const target = el("preview-project").value || undefined;
    project = target;
    el("comparison").textContent = "Comparing guidance…";
    for (const id of ["impact", "maintenance", "changes"])
      el(id).replaceChildren();
    try {
      const result = await request(
        "preview",
        {
          revision: base.revision,
          library: draft,
          normalize: true,
          project: target,
          task: el("task").value,
        },
        "POST",
      );
      if (ticket !== current) return;
      const modified = changes(base.library, result.library);
      renderPreview(
        result,
        base,
        result.library,
        (id) => {
          el("preview-project").value = id;
          el("preview-project").focus();
          el("try").click();
        },
        (id) => edit("items", id),
        modified,
      );
      preview = result;
      el("save").disabled = !modified.length;
    } catch (err) {
      if (current !== ticket) return;
      el("comparison").textContent =
        "Return to the draft to correct the problem.";
      if (err.status === 409) await recover();
      else throw err;
    }
  }
  el("task").oninput = () => {
    invalidate();
    el("comparison").textContent = "Run preview to update the suggestions.";
  };
  el("task").onkeydown = (e) => {
    if (e.key === "Enter") el("try").click();
  };
  el("preview-project").onchange = el("try").onclick = action(simulate);
  el("review").onclick = action(async () => {
    page("preview");
    const ids = new Set(
      [...draft.profiles, ...base.library.profiles].map((p) => p.id),
    );
    chooseProject(ids, project);
    await simulate();
  });
  el("back-edit").onclick = () => {
    page("writing");
    el("review").focus();
  };
  el("save").onclick = () => {
    if (!preview) return;
    el("publish-summary").textContent =
      "This replaces revision " +
      base.revision +
      " with your draft. " +
      preview.affected.length +
      " profiles will receive changes. You can restore a previous revision from history.";
    dialog("confirm-publish");
  };
  async function finish() {
    const source = report;
    draft = base = preview = old = report = record = undefined;
    ticket++;
    show("workspace");
    el("resolve").onclick = null;
    await done(source);
  }
  el("publish").onclick = action(async () => {
    if (!preview || publishing) return;
    publishing = true;
    el("publish").disabled = true;
    el("confirm-publish").oncancel = (e) => e.preventDefault();
    el("confirm-publish").querySelector("[data-close]").disabled = true;
    try {
      await request("library", {
        revision: base.revision,
        library: preview.library,
      });
      el("confirm-publish").close();
      await finish();
    } catch (err) {
      if (err.status !== 409 || !draft) throw err;
      el("confirm-publish").close();
      await recover();
    } finally {
      publishing = false;
      el("publish").disabled = false;
      el("confirm-publish").oncancel = null;
      el("confirm-publish").querySelector("[data-close]").disabled = false;
    }
  });
  el("cancel").onclick = () => {
    if (dirty() && !confirm("Discard unpublished changes?")) return;
    ticket++;
    draft = base = preview = record = old = undefined;
    el("resolve").onclick = null;
    cancel(report);
    report = undefined;
  };
  window.addEventListener("beforeunload", (e) => {
    if (dirty()) {
      e.preventDefault();
      e.returnValue = true;
    }
  });
  return (snapshot, from, preferred, id) => {
    base = snapshot;
    draft = structuredClone(base.library);
    report = from;
    project = from?.project || preferred;
    el("task").value = "";
    show("editor");
    edit("items", from?.item || id);
  };
}
