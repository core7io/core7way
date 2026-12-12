const el = (id) => document.getElementById(id);
const date = (seconds) => new Date(seconds * 1000).toLocaleDateString();
function node(tag, text) {
  const element = document.createElement(tag);
  element.textContent = text;
  return element;
}

function metrics({ inflow, projects, questions: q }) {
  const sum = (key) => inflow.reduce((n, p) => n + p[key], 0);
  el("backlog").textContent = sum("open");
  el("progress").textContent =
    sum("addressed") +
    " addressed · " +
    sum("reports") +
    " reports · " +
    sum("replies") +
    " replies";
  el("answers").textContent = q.sent
    ? q.answered + " / " + q.sent
    : "No requests yet";
  el("waiting").textContent =
    q.active +
    " active · " +
    q.expired +
    " expired · " +
    q.unavailable +
    " unavailable";
  const definite = q.worked + q.friction;
  el("worked").textContent = definite
    ? q.worked + " / " + definite
    : "No results yet";
  el("outcomes").textContent =
    q.friction +
    " reported friction · " +
    q.inconclusive +
    " inconclusive · " +
    (q.follow_ups - definite - q.inconclusive) +
    " unanswered";
  const names = new Set([...projects, ...inflow.map((p) => p.project)]);
  el("inflow").replaceChildren(
    ...[...names].map((name) => {
      const row = node("tr", "");
      const counts = inflow.find((p) => p.project === name);
      row.append(
        node("td", name + (projects.includes(name) ? "" : " (disabled)")),
        ...["reports", "replies", "open", "addressed"].map((k) =>
          node("td", counts?.[k] ?? 0),
        ),
      );
      return row;
    }),
  );
}

export function setupFeedback({ request, action, show, load, edit, itemsFor }) {
  let snapshot,
    data,
    source,
    linking,
    ticket = 0;
  const view = () => el("view").value;
  const button = (text, fn) => {
    const btn = node("button", text);
    btn.onclick = action(fn);
    return btn;
  };
  const openDialog = (id) => {
    const dialog = el(id);
    dialog.querySelector('[role="alert"]').textContent = "";
    dialog.showModal();
  };
  async function refresh(offset = 0, message = "") {
    const current = ++ticket;
    const result = await request(
      "feedback?view=" + view() + "&offset=" + offset,
    );
    if (ticket !== current) return;
    if (!snapshot || result.revision !== snapshot.revision)
      snapshot = await load();
    if (ticket !== current) return;
    data = result;
    metrics(data);
    el("ask").disabled = !data.projects.length;
    el("notice").textContent =
      message ||
      (!data.projects.length ? "No contributor projects enabled." : "");
    el("previous").disabled = !offset;
    el("next").disabled = !data.more;
    const list = el("reports");
    list.replaceChildren(
      ...data.entries.map(view() === "questions" ? question : report),
    );
    if (!data.entries.length)
      list.append(
        node(
          "article",
          view() === "open" ? "No reports need review." : "Nothing here yet.",
        ),
      );
    show("feedback");
  }
  async function change(row, operation, details = {}) {
    await request("feedback", {
      id: row.id,
      version: row.version,
      action: operation,
      ...details,
    });
    el("link").close();
    await refresh(0, "Decision saved.");
  }
  function address(row) {
    linking = row;
    el("published").min = row.received_revision + 1;
    el("published").max = snapshot.revision;
    el("published").value = snapshot.revision;
    el("guidance").replaceChildren(
      ...itemsFor(row.project).map((i) => new Option(i.title, i.id)),
    );
    el("fix").value = row.item ?? "";
    openDialog("link");
  }
  function report(row) {
    const entry = node("article", "");
    const info = [
      row.project,
      row.item ?? "General",
      "Revision " + row.revision,
    ];
    if (row.received_revision !== row.revision)
      info.push("Received at " + row.received_revision);
    info.push(date(row.created));
    entry.append(
      node("small", row.kind.toUpperCase()),
      node("h3", info.join(" · ")),
    );
    if (row.source_project)
      entry.append(
        node(
          "p",
          "Follow-up from " +
            row.source_project +
            " · Revision " +
            row.source_revision,
        ),
      );
    if (row.prompt) entry.append(node("p", row.prompt));
    entry.append(node("div", row.lesson ?? "Text removed by the owner."));
    if (row.evidence) entry.append(node("p", "Evidence — " + row.evidence));
    if (row.addressed_revision)
      entry.append(
        node(
          "p",
          "Addressed in revision " +
            row.addressed_revision +
            " · " +
            (row.addressed_item ?? "Project profile") +
            " · " +
            row.follow_ups +
            " follow-ups",
        ),
      );
    const actions = node("div", "");
    actions.className = "row";
    if (row.lesson && row.status === "open") {
      actions.append(button("Edit guidance", () => edit(row)));
      if (snapshot.revision > row.received_revision)
        actions.append(button("Link revision", () => address(row)));
      actions.append(button("Close", () => change(row, "close")));
    }
    if (row.targets?.length)
      actions.append(button("Ask another project", () => compose(row)));
    else if (row.addressed_item)
      entry.append(
        node(
          "p",
          row.current
            ? "No additional projects are eligible for this check."
            : "The item has since changed. This version can no longer be checked.",
        ),
      );
    if (
      row.lesson &&
      ["closed", "addressed"].includes(row.status) &&
      !row.follow_ups
    )
      actions.append(button("Reopen", () => change(row, "reopen")));
    if (row.lesson)
      actions.append(
        button("Remove text", () => {
          if (
            confirm(
              "Permanently remove the observation and its evidence? Its receipt and counts will remain.",
            )
          )
            return change(row, "redact");
        }),
      );
    entry.append(actions);
    return entry;
  }
  function question(row) {
    const entry = node("article", "");
    entry.append(
      node("small", row.state.toUpperCase()),
      node("h3", row.project + " · " + row.item + " · " + date(row.created)),
    );
    if (row.source_project)
      entry.append(
        node(
          "p",
          "Follow-up from " +
            row.source_project +
            " · Revision " +
            row.addressed_revision,
        ),
      );
    if (row.source_lesson)
      entry.append(node("p", "Original report — " + row.source_lesson));
    if (row.prompt) entry.append(node("div", row.prompt));
    if (row.answer) {
      entry.append(
        node("p", row.answer + " — " + (row.lesson ?? "Text removed.")),
      );
      if (row.evidence) entry.append(node("p", "Evidence — " + row.evidence));
    } else if (!row.withdrawn) {
      entry.append(
        node(
          "p",
          (row.state === "expired" ? "Expired " : "Expires ") +
            date(row.expires),
        ),
      );
      entry.append(
        button("Withdraw", async () => {
          if (!confirm("Withdraw this question and remove its text?")) return;
          await request("questions/withdraw", { id: row.id });
          await refresh(0, "Question withdrawn.");
        }),
      );
    }
    return entry;
  }
  function targets() {
    const items = itemsFor(el("recipient").value).filter(
      (i) => !source || i.id === source.addressed_item,
    );
    el("target").replaceChildren(
      ...items.map((i) => new Option(i.title, i.id)),
    );
  }
  function compose(row) {
    source = row;
    const choices =
      row?.targets ?? data.projects.filter((p) => itemsFor(p).length);
    if (!choices.length)
      throw Error("No other enabled project receives this guidance.");
    el("ask-title").textContent = row
      ? "Check revision " + row.addressed_revision + " in another project"
      : "Ask a project";
    el("recipient").replaceChildren(...choices.map((p) => new Option(p, p)));
    el("prompt").value = "";
    targets();
    openDialog("compose");
  }
  el("question").onsubmit = action(async () => {
    await request("questions", {
      revision: snapshot.revision,
      project: el("recipient").value,
      item: el("target").value,
      prompt: el("prompt").value,
      source: source?.id,
    });
    el("compose").close();
    el("view").value = "questions";
    await refresh(0, "Question sent.");
  });
  el("address").onsubmit = action(() =>
    change(linking, "address", {
      revision: el("published").valueAsNumber,
      item: el("fix").value.trim() || undefined,
    }),
  );
  el("cancel-address").onclick = () => el("link").close();
  el("cancel-question").onclick = () => el("compose").close();
  el("ask").onclick = action(() => compose());
  el("recipient").onchange = targets;
  el("previous").onclick = action(() =>
    refresh(Math.max(0, data.offset - data.pageSize)),
  );
  el("next").onclick = action(() => refresh(data.offset + data.pageSize));
  el("view").onchange =
    el("refresh").onclick =
    el("feedback-open").onclick =
      action(() => refresh());
  return {
    afterPublish: async (row) => {
      await refresh(
        0,
        "Revision published. Link it if it addressed the report.",
      );
      address(row);
    },
  };
}
