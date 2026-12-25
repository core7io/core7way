// Library drafts live in memory. A conflict is resolved against a specific
// server snapshot, never against the revision last viewed elsewhere.
const same = (left, right) =>
  left === right ||
  (Array.isArray(left) &&
    Array.isArray(right) &&
    left.length === right.length &&
    left.every((v, i) => v === right[i]));
export function changes(before, after) {
  const result = [];
  for (const group of ["items", "profiles"]) {
    const left = new Map(before[group].map((row) => [row.id, row]));
    const right = new Map(after[group].map((row) => [row.id, row]));
    for (const id of new Set([...left.keys(), ...right.keys()])) {
      const from = left.get(id),
        to = right.get(id);
      const fields = [
        ...new Set([...Object.keys(from ?? {}), ...Object.keys(to ?? {})]),
      ].filter((key) => !same(from?.[key], to?.[key]));
      if (fields.length) result.push({ group, id, from, to, fields });
    }
  }
  return result;
}

export function replace(library, group, id, value) {
  const rows = library[group],
    i = rows.findIndex((row) => row.id === id);
  if (!value) {
    if (i !== -1) rows.splice(i, 1);
  } else if (i === -1) rows.push(structuredClone(value));
  else rows[i] = structuredClone(value);
}

export const delivery = ["include", "always", "onDemand", "exclude"];
const assignments = (profile, id) =>
  delivery.filter((key) => profile[key]?.includes(id));
function assign(profile, id, keys) {
  for (const key of delivery) {
    const values = profile[key] ?? [];
    if (keys.includes(key) === values.includes(id)) continue;
    const next = keys.includes(key)
      ? [...values, id]
      : values.filter((v) => v !== id);
    if (key === "onDemand" && !next.length) delete profile[key];
    else profile[key] = next;
  }
}

// A single delivery decision spans several arrays. Merge by item so revoking
// access conflicts with promoting the same item, but never with editing another.
function mergeDelivery(change, latest, mine, contested) {
  const ids = new Set(
    delivery.flatMap((key) => [
      ...(change.from[key] ?? []),
      ...(change.to[key] ?? []),
    ]),
  );
  for (const id of ids) {
    const before = assignments(change.from, id),
      after = assignments(change.to, id),
      current = assignments(latest, id);
    if (same(before, after) || same(current, after)) continue;
    assign(mine, id, after);
    if (same(before, current)) assign(latest, id, after);
  }
  for (const key of delivery)
    if (!same(mine[key], latest[key])) contested.push(key);
}

export function reconcile(base, draft, current) {
  const combined = structuredClone(current),
    conflicts = [];
  const theirs = new Map(
    changes(base, current).map((change) => [
      change.group + "/" + change.id,
      change,
    ]),
  );
  for (const change of changes(base, draft)) {
    const other = theirs.get(change.group + "/" + change.id);
    if (!other) {
      replace(combined, change.group, change.id, change.to);
      continue;
    }
    if (JSON.stringify(other.to) === JSON.stringify(change.to)) continue;
    if (!change.from || !change.to || !other.to) {
      conflicts.push({ ...change, latest: other.to });
      continue;
    }
    // Keep disjoint edits even when the owner has to choose a contested field.
    const latest = structuredClone(other.to),
      mine = structuredClone(other.to);
    const contested = [];
    if (change.group === "profiles")
      mergeDelivery(change, latest, mine, contested);
    for (const key of change.fields) {
      if (change.group === "profiles" && delivery.includes(key)) continue;
      if (key in change.to) mine[key] = structuredClone(change.to[key]);
      else delete mine[key];
      if (other.fields.includes(key) && !same(mine[key], latest[key]))
        contested.push(key);
      else if (key in mine) latest[key] = mine[key];
      else delete latest[key];
    }
    replace(combined, change.group, change.id, latest);
    if (contested.length)
      conflicts.push({ ...change, to: mine, latest, fields: contested });
  }
  return { combined, conflicts };
}

export function setDelivery(profile, id, value) {
  // Preserve a direct grant when moving a local default to on-demand access.
  const preserve =
    value === "onDemand" &&
    !profile.exclude.includes(id) &&
    (profile.include.includes(id) || profile.always.includes(id));
  assign(profile, id, preserve ? ["include", value] : [value]);
}

export function removeItem(library, id) {
  for (const profile of library.profiles) setDelivery(profile, id, "");
  replace(library, "items", id);
}
