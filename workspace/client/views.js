function numberKey(n) {
  const [i, f = ""] = String(n).split(".");
  return BigInt(i + f.padEnd(8, "0"));
}
function compare(a, b, p) {
  if (p?.type === "number") return Number(numberKey(a) - numberKey(b));
  if (p?.type === "date") return Date.parse(a) - Date.parse(b);
  const label = (v) =>
    p?.settings.options?.find((o) => o.id === v)?.label ?? String(v);
  return label(a).localeCompare(label(b), undefined, {
    numeric: true,
    sensitivity: "base",
  });
}
export function visibleRows(db, config) {
  const prop = (k) => db.properties.find((p) => p.id === k);
  const get = (r, k) => (k === "title" ? r.title : r.cells[k]);
  const rows = db.rows.filter((r) =>
    (config.filters || []).every(({ property: k, op, value }) => {
      const v = get(r, k);
      if (op === "empty") return v == null;
      if (v == null) return false;
      if (Array.isArray(v)) return v.includes(value);
      const n = compare(v, value, prop(k));
      return op === "gt"
        ? n > 0
        : op === "lt"
          ? n < 0
          : op === "contains"
            ? String(v).toLowerCase().includes(value.toLowerCase())
            : n === 0;
    }),
  );
  const key = config.sort;
  if (key)
    rows.sort((a, b) => {
      const x = get(a, key),
        y = get(b, key);
      if (x == null || y == null) return Number(x == null) - Number(y == null);
      return compare(x, y, prop(key)) * (config.desc ? -1 : 1);
    });
  return rows;
}
