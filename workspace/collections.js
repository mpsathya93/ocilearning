import { z } from "zod";
import { randomUUID } from "node:crypto";
import { id, check, found } from "./db.js";
import { match, projects } from "./access.js";
import { create } from "./pages.js";

const label = z.string().trim().min(1).max(150);
const options = z
  .array(z.object({ id: z.string().regex(/^[\w-]{1,64}$/), label }))
  .max(150);
const property = z.object({
  name: label.refine((s) => s.toLowerCase() !== "title"),
  type: z.enum([
    "text",
    "number",
    "date",
    "checkbox",
    "select",
    "multi_select",
    "url",
  ]),
  settings: z
    .object({
      options: options.default([]),
      currency: z.enum(["", "INR", "USD", "EUR", "GBP", "JPY"]).default(""),
      timeZone: z
        .string()
        .refine((t) => {
          try {
            new Intl.DateTimeFormat("en", { timeZone: t });
            return true;
          } catch {
            return false;
          }
        })
        .default("UTC"),
    })
    .prefault({}),
});
const view = z.object({
  name: label,
  type: z.enum(["table", "board"]),
  config: z
    .object({
      visible: z.array(id).nullable().default(null),
      group: id.nullable().default(null),
      sort: z
        .union([id, z.literal("title")])
        .nullable()
        .default(null),
      desc: z.boolean().default(false),
      filters: z
        .array(
          z.object({
            property: z.union([id, z.literal("title")]),
            op: z.enum(["is", "contains", "empty", "gt", "lt"]),
            value: z.string().max(500),
          }),
        )
        .max(20)
        .default([]),
    })
    .prefault({}),
});
function validateView(data, props) {
  const { config: c } = data;
  const find = (k) => props.find((p) => p.id === k);
  check(!c.visible || c.visible.every(find));
  check(!c.sort || c.sort === "title" || find(c.sort));
  check(data.type === "board" ? find(c.group)?.type === "select" : !c.group);
  for (const f of c.filters) {
    const p = find(f.property);
    check(p || f.property === "title");
    if (f.op !== "empty" && p) {
      if (["select", "multi_select"].includes(p.type))
        check(p.settings.options.some((o) => o.id === f.value));
      if (p.type === "number") decimal.parse(f.value);
      if (p.type === "checkbox") check(["true", "false"].includes(f.value));
      if (p.type === "date") check(Number.isFinite(Date.parse(f.value)));
    }
  }
}
const decimal = z.string().regex(/^-?\d{1,22}(\.\d{1,8})?$/);
function cell(prop, v) {
  const vals = [null, null, null, null, null];
  const option = (s) => {
    check(
      prop.settings.options.some((o) => o.id === s),
      422,
      "unknown_option",
    );
    return s;
  };
  switch (prop.type) {
    case "text":
      vals[0] = z.string().max(15000).parse(v);
      break;
    case "url":
      vals[0] = z
        .string()
        .url()
        .regex(/^https?:\/\//i)
        .max(2048)
        .parse(v);
      break;
    case "number":
      vals[1] = decimal.parse(typeof v === "number" ? String(v) : v);
      break;
    case "date":
      vals[2] = new Date(z.iso.datetime().parse(v));
      break;
    case "checkbox":
      vals[3] = Number(z.boolean().parse(v));
      break;
    case "select":
      vals[0] = option(v);
      break;
    case "multi_select":
      const a = z.array(z.string()).max(150).parse(v);
      check(new Set(a).size === a.length);
      vals[4] = JSON.stringify(a.map(option));
      break;
  }
  return vals;
}
const propsFor = (q, c) =>
  q(
    "SELECT id,name,property_type type,settings FROM collection_properties WHERE collection_id=? ORDER BY sort_key,id",
    c,
  );
async function addProperty(q, c, input) {
  const { name, type, settings } = property.parse(input);
  const a = settings.options;
  check(
    new Set(a.map((o) => o.id)).size === a.length &&
      new Set(a.map((o) => o.label.toLowerCase())).size === a.length,
  );
  const r = await q(
    "INSERT INTO collection_properties(collection_id,name,property_type,settings,sort_key) VALUES(?,?,?,?,?)",
    c,
    name,
    type,
    JSON.stringify(settings),
    (1 + (await propsFor(q, c)).length) * 1024,
  );
  return String(r.insertId);
}
async function addView(q, c, input) {
  const data = view.parse(input);
  validateView(data, await propsFor(q, c));
  const r = await q(
    "INSERT INTO collection_views(collection_id,name,view_type,config) VALUES(?,?,?,?)",
    c,
    data.name,
    data.type,
    JSON.stringify(data.config),
  );
  return String(r.insertId);
}
function choice(labels) {
  return { options: labels.map((label) => ({ label, id: randomUUID() })) };
}
async function read(ctx, req, min = 1) {
  const { q } = ctx,
    c = req.params.c;
  const col = found(
    (
      await q(
        "SELECT id,name,host_page_id hostId FROM collections WHERE id=?" +
          (min > 1 ? " FOR UPDATE" : ""),
        c,
      )
    )[0],
  );
  const host = ctx.page(col.hostId, min);
  if (min > 1) {
    await q("SELECT id FROM pages WHERE id=? FOR UPDATE", host.id);
    match(host, req.get("If-Match"));
  }
  return { ...col, host: ctx.summary(host), properties: await propsFor(q, c) };
}
export function collections(route) {
  if (!projects) return;
  route("get", "/workspaces/:w/collections", async (ctx) => {
    const data = await ctx.q(
      "SELECT id,name,host_page_id hostId FROM collections WHERE workspace_id=? ORDER BY id",
      ctx.w,
    );
    return data.filter((c) => ctx.visible(ctx.map.get(c.hostId)));
  });
  route(
    "post",
    "/pages/:p/collections",
    async (ctx, req) => {
      const { q, w } = ctx,
        p = ctx.page(req.params.p, 3);
      match(p, req.get("If-Match"));
      const { name, template } = z
        .object({
          name: label,
          template: z.enum(["projects", "empty"]).default("projects"),
        })
        .parse(req.body);
      const c = String(
        (
          await q(
            "INSERT INTO collections(workspace_id,host_page_id,name) VALUES(?,?,?)",
            w,
            p.id,
            name,
          )
        ).insertId,
      );
      await addView(q, c, { name: "Table", type: "table" });
      if (template === "projects") {
        const group = await addProperty(q, c, {
          name: "Status",
          type: "select",
          settings: choice(["Not started", "In progress", "Done"]),
        });
        await addProperty(q, c, {
          name: "Budget",
          type: "number",
          settings: { currency: "INR" },
        });
        await addProperty(q, c, {
          name: "Due",
          type: "date",
          settings: { timeZone: "Asia/Kolkata" },
        });
        await addProperty(q, c, {
          name: "Parts",
          type: "multi_select",
          settings: choice([
            "Sensor",
            "Display",
            "Battery",
            "Controller",
            "PCB",
            "Motor",
            "Wi-Fi",
          ]),
        });
        await addView(q, c, {
          name: "Board",
          type: "board",
          config: { group },
        });
      }
      await q("UPDATE pages SET revision=revision+1 WHERE id=?", p.id);
      return { id: c };
    },
    201,
  );
  route("get", "/collections/:c", async (ctx, req) => {
    const col = await read(ctx, req),
      { q } = ctx;
    const views = await q(
      "SELECT id,name,view_type type,config FROM collection_views WHERE collection_id=? AND view_type IN ('table','board') ORDER BY sort_key,id",
      col.id,
    );
    const rows = new Map();
    for (const { page_id: key } of await q(
      "SELECT page_id FROM collection_rows WHERE collection_id=? ORDER BY sort_key,page_id",
      col.id,
    )) {
      const p = ctx.map.get(key);
      if (p && ctx.visible(p)) rows.set(key, { ...ctx.summary(p), cells: {} });
    }
    for (const v of await q(
      "SELECT * FROM property_values WHERE collection_id=?",
      col.id,
    )) {
      const row = rows.get(v.page_id);
      if (row)
        row.cells[v.property_id] =
          v.text_value ??
          v.number_value ??
          v.date_value ??
          v.json_value ??
          !!v.bool_value;
    }
    return { ...col, views, rows: [...rows.values()] };
  });
  route(
    "post",
    "/collections/:c/rows",
    async (ctx, req) => {
      const col = await read(ctx, req, 3);
      const page = await create(ctx, {
        title: req.body.title,
        parentId: col.hostId,
      });
      await ctx.q(
        "INSERT INTO collection_rows(workspace_id,collection_id,page_id,sort_key) VALUES(?,?,?,?)",
        ctx.w,
        col.id,
        page.id,
        page.position,
      );
      return page;
    },
    201,
  );
  route("patch", "/collections/:c/rows/:row", async (ctx, req) => {
    const col = await read(ctx, req);
    ctx.page(col.hostId, 3);
    const row = ctx.page(req.params.row, 3);
    found(
      (
        await ctx.q(
          "SELECT page_id FROM collection_rows WHERE collection_id=? AND page_id=? FOR UPDATE",
          col.id,
          row.id,
        )
      )[0],
    );
    await ctx.q("SELECT id FROM pages WHERE id=? FOR UPDATE", row.id);
    match(row, req.get("If-Match") || req.body.revision);
    const prop = col.properties.find((p) => p.id === req.body.propertyId);
    check(prop, 422, "unknown_property");
    const v = req.body.value;
    const params = [col.id, row.id, prop.id];
    const clear =
      v === null ||
      v === "" ||
      (prop.type === "multi_select" && Array.isArray(v) && !v.length);
    const values = clear ? null : cell(prop, v);
    await ctx.q(
      "DELETE FROM property_values WHERE collection_id=? AND page_id=? AND property_id=?",
      ...params,
    );
    if (values)
      await ctx.q(
        "INSERT INTO property_values(collection_id,page_id,property_id,text_value,number_value,date_value,bool_value,json_value) VALUES(?,?,?,?,?,?,?,?)",
        ...params,
        ...values,
      );
    await ctx.q("UPDATE pages SET revision=revision+1 WHERE id=?", row.id);
    return {
      revision: String(BigInt(row.revision) + 1n),
      propertyId: prop.id,
      value: clear ? null : v,
    };
  });
  route("patch", "/collections/:c", async (ctx, req) => {
    const col = await read(ctx, req, 4),
      { q } = ctx,
      c = col.id;
    const { action, data, key } = req.body;
    let result = c;
    if (action === "rename")
      await q("UPDATE collections SET name=? WHERE id=?", label.parse(data), c);
    else if (action === "addProperty") result = await addProperty(q, c, data);
    else if (action === "editProperty") {
      const old = found(col.properties.find((p) => p.id === key));
      const next = property.parse(data),
        opts = next.settings.options;
      check(
        old.type === next.type &&
          old.settings.options.every((o) => opts.some((n) => n.id === o.id)),
        409,
        "migration_required",
      );
      check(
        new Set(opts.map((o) => o.id)).size === opts.length &&
          new Set(opts.map((o) => o.label.toLowerCase())).size === opts.length,
      );
      await q(
        "UPDATE collection_properties SET name=?,settings=? WHERE id=?",
        next.name,
        JSON.stringify(next.settings),
        key,
      );
    } else if (action === "addView") result = await addView(q, c, data);
    else if (action === "editView") {
      const next = view.parse(data);
      validateView(next, col.properties);
      found(
        (
          await q(
            "SELECT id FROM collection_views WHERE collection_id=? AND id=?",
            c,
            id.parse(key),
          )
        )[0],
      );
      await q(
        "UPDATE collection_views SET config=?,name=?,view_type=? WHERE id=?",
        JSON.stringify(next.config),
        next.name,
        next.type,
        key,
      );
      result = key;
    } else check(false);
    await q("UPDATE pages SET revision=revision+1 WHERE id=?", col.hostId);
    return { id: result };
  });
}
