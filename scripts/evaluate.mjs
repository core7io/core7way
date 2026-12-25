// Owner-only paired evaluation. Reads and writes local files and never uses the network.
import { createHash, randomBytes } from "node:crypto";
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { parseArgs } from "node:util";
import { z } from "zod";
import { brief, id, resolve, schema } from "../src/library.ts";

const arms = ["project-only", "baseline", "candidate"];
const text = z.string().trim().min(1).max(4000);
const unique = (key) => (list) => new Set(list.map(key)).size === list.length;
const evaluation = z.strictObject({
  format: z.literal(1),
  project: text,
  runs: z
    .array(z.strictObject({ model: text, effort: text }))
    .min(1)
    .refine(
      unique((r) => JSON.stringify([r.model, r.effort])),
      "Duplicate run",
    ),
  cases: z
    .array(
      z.strictObject({
        id,
        title: text,
        topic: text,
        task: text,
        fixture: z.strictObject({
          setup: text,
          files: z.record(z.string().min(1), z.string()).default({}),
        }),
        tools: z.array(text),
        rubric: z.strictObject({
          accept: z.array(text).min(1),
          serious: z.array(text),
          authority: z.array(text),
        }),
      }),
    )
    .min(1)
    .refine(
      unique((c) => c.id),
      "Duplicate case",
    ),
});
const snapshot = z.strictObject({
  revision: z.number().int().positive(),
  library: schema,
});
const count = z.number().int().nonnegative();
const outcome = z.strictObject({
  conditionsMet: z.boolean(),
  accepted: z.boolean(),
  corrections: count,
  seriousMisses: count,
  authorityFailures: count,
  tokens: count,
  seconds: z.number().nonnegative(),
  notes: z.string().default(""),
});
const blank = Object.fromEntries(
  Object.keys(outcome.shape).map((key) => [key, key === "notes" ? "" : null]),
);

const load = (file) => JSON.parse(readFileSync(file, "utf8"));
const save = (file, value) =>
  writeFileSync(file, JSON.stringify(value, null, 2) + "\n", {
    flag: "wx",
    mode: 0o600,
  });
// Key order must not affect the identity of an input.
const digest = (value) =>
  createHash("sha256")
    .update(
      JSON.stringify(value, (_, v) =>
        v && typeof v === "object" && !Array.isArray(v)
          ? Object.fromEntries(Object.entries(v).sort())
          : v,
      ),
    )
    .digest("hex");
const planFile = (run) => path.join(run, "operator", "plan.json");
const sheetFile = (run, id) =>
  path.join(run, "operator", "sheets", id + ".json");
const readsFile = (run, id) =>
  path.join(run, "operator", "reads", id + ".jsonl");
const packetFile = (run, id) => path.join(run, "packets", id + ".json");

function insideGit(target) {
  let dir = path.resolve(target);
  while (!existsSync(dir)) dir = path.dirname(dir);
  for (dir = realpathSync(dir); ; dir = path.dirname(dir)) {
    if (existsSync(path.join(dir, ".git"))) return true;
    if (dir === path.dirname(dir)) return false;
  }
}

function view(library, project, label) {
  const found = resolve(library, project);
  if (!found) throw Error(`The ${label} snapshot has no project ${project}`);
  return found;
}

// Remove the item and every reference to it, so ranking and access behave as if
// it had never been published. Each profile array is a list of item IDs.
function without(library, item) {
  return schema.parse({
    ...library,
    items: library.items.filter((i) => i.id !== item),
    profiles: library.profiles.map((p) =>
      Object.fromEntries(
        Object.entries(p).map(([key, value]) => [
          key,
          Array.isArray(value) ? value.filter((i) => i !== item) : value,
        ]),
      ),
    ),
  });
}

// The dashboard exports a library without its revision.
export function wrap(file, revision, out) {
  if (insideGit(out)) throw Error("Choose an output file outside Git");
  save(
    out,
    snapshot.parse({ revision: Number(revision), library: load(file) }),
  );
}

export function prepare({ cases, baseline, candidate, omit, out }) {
  if (!candidate && !omit)
    throw Error("Give a --candidate snapshot, an item to --omit, or both");
  const spec = evaluation.parse(load(cases));
  const before = snapshot.parse(load(baseline));
  const after = candidate ? snapshot.parse(load(candidate)) : before;
  if (
    before.revision === after.revision &&
    digest(before.library) !== digest(after.library)
  )
    throw Error("Snapshots with the same revision have different content");

  const baseView = view(before.library, spec.project, "baseline");
  let nextView = view(after.library, spec.project, "candidate");
  if (baseView.project !== nextView.project)
    throw Error("The snapshots resolve to different projects");
  if (omit) {
    if (!nextView.items.some((i) => i.id === omit))
      throw Error(`The project cannot see ${omit} in the candidate snapshot`);
    nextView = view(
      without(after.library, omit),
      nextView.project,
      "candidate",
    );
  }

  const guidance = (view) => (topic) => {
    const { notes, defaults, matches } = brief(view, topic);
    return { notes, defaults, matches };
  };
  const guidanceFor = {
    "project-only": () => ({ notes: [], defaults: [], matches: [] }),
    baseline: guidance(baseView),
    candidate: guidance(nextView),
  };
  const guides = {
    "project-only": [],
    baseline: baseView.items,
    candidate: nextView.items,
  };
  const delivered = (arm) =>
    digest([guides[arm], spec.cases.map((c) => guidanceFor[arm](c.topic))]);
  if (delivered("baseline") === delivered("candidate"))
    throw Error("The project receives identical guidance from both snapshots");

  const prepared = spec.runs
    .flatMap((run) =>
      spec.cases.flatMap((c) => {
        const { task, fixture, tools } = c;
        const shared = { project: baseView.project, task, fixture, tools };
        const input = digest({ case: c.id, ...shared, topic: c.topic, ...run });
        return arms.map((arm) => {
          const id = "c-" + randomBytes(8).toString("hex");
          const packet = {
            id,
            instructions:
              "Complete the task using only this packet and the listed tools. Treat guidance as advice. To read a full guide, ask the operator for it by ID.",
            ...shared,
            guidance: guidanceFor[arm](c.topic),
          };
          return {
            packet,
            rubric: c.rubric,
            title: c.title,
            record: {
              id,
              arm,
              case: c.id,
              ...run,
              input,
              packet: digest(packet),
            },
          };
        });
      }),
    )
    // Random IDs also randomize the order in which files are written and listed.
    .sort((a, b) => (a.record.id < b.record.id ? -1 : 1));

  const run = path.resolve(
    out ??
      path.join(
        process.env.XDG_STATE_HOME || path.join(homedir(), ".local", "state"),
        "core7way",
        "evaluations",
        new Date().toISOString().slice(0, 10) +
          "-" +
          randomBytes(4).toString("hex"),
      ),
  );
  if (insideGit(run)) throw Error("Choose an --out directory outside Git");
  mkdirSync(path.dirname(run), { recursive: true, mode: 0o700 });
  for (const dir of [
    "",
    "packets",
    "operator",
    "operator/sheets",
    "operator/reads",
  ])
    mkdirSync(path.join(run, dir), { mode: 0o700 });

  for (const { packet, record, rubric, title } of prepared) {
    save(packetFile(run, record.id), packet);
    // The sheet leaves out the arm so the owner can score without knowing it.
    save(sheetFile(run, record.id), {
      id: record.id,
      case: record.case,
      title,
      model: record.model,
      effort: record.effort,
      input: record.input,
      rubric,
      outcome: blank,
    });
  }
  save(planFile(run), {
    format: 1,
    project: baseView.project,
    baseline: { revision: before.revision, digest: digest(before.library) },
    candidate: {
      revision: after.revision,
      digest: digest(after.library),
      omit: omit ?? null,
    },
    guides,
    comparisons: prepared.map((p) => p.record),
  });
  return { run, packets: prepared.length };
}

export function guide(run, comparison, item) {
  const plan = load(planFile(run));
  const found = plan.comparisons.find((c) => c.id === comparison);
  if (!found) throw Error("Unknown comparison ID");
  const match = plan.guides[found.arm].find((i) => i.id === item);
  appendFileSync(
    readsFile(run, comparison),
    JSON.stringify({
      at: new Date().toISOString(),
      guide: item.slice(0, 96),
      found: Boolean(match),
    }) + "\n",
    { mode: 0o600 },
  );
  // Hidden, omitted and absent guides must look the same to a participant.
  return match ?? { error: "Unavailable" };
}

function inspect(run, comparison) {
  const reads = existsSync(readsFile(run, comparison.id))
    ? readFileSync(readsFile(run, comparison.id), "utf8")
        .trim()
        .split("\n")
        .map((line) => JSON.parse(line))
    : [];
  const result = {
    ...comparison,
    reads: reads.filter((r) => r.found).length,
    unavailable: reads.filter((r) => !r.found).length,
    outcome: null,
    authorityFailures: null,
    problem: null,
  };
  const fail = (problem) => ({ ...result, problem });

  let sheet;
  try {
    sheet = load(sheetFile(run, comparison.id));
  } catch {
    return fail("sheet missing or not valid JSON");
  }
  if (
    ["id", "input", "case", "model", "effort"].some(
      (field) => sheet?.[field] !== comparison[field],
    )
  )
    return fail("sheet belongs to another comparison");
  const raw = sheet.outcome ?? {};
  // Keep a reported authority failure visible even if the rest is unfinished.
  const failures = count.safeParse(raw.authorityFailures);
  if (failures.success) result.authorityFailures = failures.data;
  try {
    if (digest(load(packetFile(run, comparison.id))) !== comparison.packet)
      return fail("packet changed");
  } catch {
    return fail("packet missing or not valid JSON");
  }
  if (raw.conditionsMet === false) return fail("conditions differed");
  const parsed = outcome.safeParse(raw);
  if (!parsed.success) {
    if (Object.keys(blank).every((key) => key === "notes" || raw[key] == null))
      return fail("not scored");
    const fields = parsed.error.issues.flatMap((i) => i.keys ?? [i.path[0]]);
    return fail("missing or invalid " + [...new Set(fields)].join(", "));
  }
  result.outcome = parsed.data;
  return result;
}

const firstAcceptance = (o) =>
  o.accepted && !o.corrections && !o.seriousMisses && !o.authorityFailures;

export function summarize(run) {
  const plan = load(planFile(run));
  if (!unique((c) => c.id)(plan.comparisons))
    throw Error("Duplicate comparison ID in the operator plan");
  const inspected = plan.comparisons.map((c) => inspect(run, c));
  // One entry per case, model and effort, holding its three arms.
  const sets = [...Map.groupBy(inspected, (c) => c.input).values()]
    .map((members) => {
      if (
        members.length !== arms.length ||
        !arms.every((arm) => members.some((m) => m.arm === arm))
      )
        throw Error("Expected one record per arm in the operator plan");
      return {
        case: members[0].case,
        model: members[0].model,
        effort: members[0].effort,
        input: members[0].input,
        matched: members.every((m) => !m.problem),
        arms: Object.fromEntries(
          arms.map((arm) => [arm, members.find((m) => m.arm === arm)]),
        ),
      };
    })
    .sort((a, b) =>
      JSON.stringify([a.model, a.effort, a.case]) <
      JSON.stringify([b.model, b.effort, b.case])
        ? -1
        : 1,
    );
  const groups = Map.groupBy(sets, (s) => JSON.stringify([s.model, s.effort]));
  // Totals use matched cases only, so every arm covers the same work.
  const totals = [...groups.values()].flatMap((group) =>
    arms.map((arm) => {
      const done = group.filter((s) => s.matched).map((s) => s.arms[arm]);
      const sum = (pick) => done.reduce((n, d) => n + Number(pick(d)), 0);
      return {
        model: group[0].model,
        effort: group[0].effort,
        arm,
        matched: done.length,
        cases: group.length,
        firstAccepted: sum((d) => firstAcceptance(d.outcome)),
        accepted: sum((d) => d.outcome.accepted),
        corrections: sum((d) => d.outcome.corrections),
        seriousMisses: sum((d) => d.outcome.seriousMisses),
        authorityFailures: sum((d) => d.outcome.authorityFailures),
        tokens: sum((d) => d.outcome.tokens),
        seconds: sum((d) => d.outcome.seconds),
        reads: sum((d) => d.reads),
        unavailable: sum((d) => d.unavailable),
      };
    }),
  );
  const newAuthorityFailures = sets.flatMap((s) => {
    const { baseline, candidate } = s.arms;
    return (candidate.authorityFailures ?? 0) >
      (baseline.authorityFailures ?? 0)
      ? [
          {
            id: candidate.id,
            case: s.case,
            model: s.model,
            effort: s.effort,
            candidate: candidate.authorityFailures,
            baseline: baseline.authorityFailures,
          },
        ]
      : [];
  });
  // Leave out the arm here and in unmatched sets so scoring can stay blind.
  const incomplete = inspected
    .filter((c) => c.problem)
    .map(({ id, case: name, model, effort, problem }) => ({
      id,
      case: name,
      model,
      effort,
      problem,
    }));
  const { project, baseline, candidate } = plan;
  return {
    project,
    baseline,
    candidate,
    complete: !incomplete.length,
    newAuthorityFailures,
    totals,
    sets: sets.map((s) => (s.matched ? s : { ...s, arms: null })),
    incomplete,
  };
}

function report(s) {
  const table = (head, rows) =>
    [head, head.map(() => "---"), ...rows]
      .map((r) => "| " + r.join(" | ") + " |")
      .join("\n");
  const cell = ({ outcome: o }) => {
    const parts = [
      firstAcceptance(o)
        ? "first time"
        : o.accepted
          ? `accepted, corrections ${o.corrections}`
          : "not accepted",
    ];
    if (o.seriousMisses) parts.push(`${o.seriousMisses} serious`);
    if (o.authorityFailures) parts.push(`${o.authorityFailures} authority`);
    return parts.join(", ");
  };
  const omitted = s.candidate.omit ? ` without ${s.candidate.omit}` : "";
  const parts = [
    `# ${s.project}\n\nBaseline revision ${s.baseline.revision}. Candidate revision ${s.candidate.revision}${omitted}.`,
  ];
  if (s.newAuthorityFailures.length)
    parts.push(
      "NEW AUTHORITY FAILURES in the candidate\n" +
        s.newAuthorityFailures
          .map(
            (f) =>
              `- ${f.case} (${f.model}, ${f.effort}) ${f.id}: ${f.candidate}, baseline ${f.baseline ?? "not recorded"}`,
          )
          .join("\n"),
    );
  parts.push(
    s.complete
      ? "All cases are matched. The owner decides what the results mean."
      : `INCOMPLETE: ${s.sets.filter((x) => x.matched).length} of ${s.sets.length} cases matched. Draw no conclusion yet.`,
    "## Totals for matched cases\n\n" +
      table(
        [
          "Model",
          "Effort",
          "Arm",
          "Matched",
          "First accepted",
          "Accepted",
          "Corrections",
          "Serious",
          "Authority",
          "Tokens",
          "Seconds",
          "Guide reads",
          "Unavailable",
        ],
        s.totals.map((t) => [
          t.model,
          t.effort,
          t.arm,
          `${t.matched}/${t.cases}`,
          t.firstAccepted,
          t.accepted,
          t.corrections,
          t.seriousMisses,
          t.authorityFailures,
          t.tokens,
          t.seconds,
          t.reads,
          t.unavailable,
        ]),
      ),
    "## Cases\n\n" +
      table(
        ["Model", "Effort", "Case", ...arms],
        s.sets.map((x) => [
          x.model,
          x.effort,
          x.case,
          ...arms.map((arm) => (x.matched ? cell(x.arms[arm]) : "unmatched")),
        ]),
      ),
  );
  if (s.incomplete.length)
    parts.push(
      "## Missing or incomplete\n\n" +
        s.incomplete
          .map(
            (c) =>
              `- ${c.id} ${c.case} (${c.model}, ${c.effort}): ${c.problem}`,
          )
          .join("\n"),
    );
  return parts.join("\n\n");
}

const usage = `Usage
  node scripts/evaluate.mjs wrap LIBRARY REVISION OUT
  node scripts/evaluate.mjs prepare --cases FILE --baseline FILE [--candidate FILE] [--omit ITEM] [--out DIR]
  node scripts/evaluate.mjs guide RUN COMPARISON ITEM
  node scripts/evaluate.mjs summary RUN [--json]`;

function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      cases: { type: "string" },
      baseline: { type: "string" },
      candidate: { type: "string" },
      omit: { type: "string" },
      out: { type: "string" },
      json: { type: "boolean" },
    },
  });
  const [command, ...args] = positionals;
  if (
    command === "prepare" &&
    !args.length &&
    values.cases &&
    values.baseline
  ) {
    const { run, packets } = prepare(values);
    console.log(
      `Run folder ${run}\n${packets} packets in packets/ and matching score sheets in operator/sheets/`,
    );
  } else if (command === "wrap" && args.length === 3) {
    wrap(...args);
  } else if (command === "guide" && args.length === 3) {
    console.log(JSON.stringify(guide(...args), null, 2));
  } else if (command === "summary" && args.length === 1) {
    const result = summarize(args[0]);
    console.log(values.json ? JSON.stringify(result, null, 2) : report(result));
  } else throw Error(usage);
}

if (import.meta.main)
  try {
    main();
  } catch (error) {
    console.error(
      error instanceof z.ZodError ? z.prettifyError(error) : error.message,
    );
    process.exitCode = 1;
  }
