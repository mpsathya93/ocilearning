import { z } from "zod";
import { id, check, found } from "./db.js";
import { lineage, match, position } from "./access.js";

export const title = z
  .string()
  .max(500)
  .transform((s) => s.trim() || "Untitled");
const blockId = z.union([id, z.string().regex(/^new-[\w-]{1,64}$/)]);
const document = z.object({
  title,
  blocks: z
    .array(
      z.object({
        id: blockId,
        parentId: blockId.nullable(),
        type: z.enum([
          "paragraph",
          "h1",
          "h2",
          "h3",
          "bullet",
          "number",
          "todo",
          "quote",
          "divider",
          "code",
        ]),
        text: z.string().max(200000),
        checked: z.boolean().default(false),
      }),
    )
    .max(2000),
});
export async function create(ctx, input) {
  const { q, user, w, role } = ctx;
  const { title: name, parentId } = z
    .object({
      title: title.default("Untitled"),
      parentId: id.nullable().default(null),
    })
    .parse(input);
  if (parentId)
    check(
      lineage(ctx.map, ctx.page(parentId, 3)).length < 20,
      409,
      "page_depth",
    );
  else check(role !== "guest", 403, "insufficient_permission");
  const sort = await position(ctx, parentId);
  const r = await q(
    "INSERT INTO pages(workspace_id,parent_id,created_by,title,visibility,sort_key) VALUES(?,?,?,?,?,?)",
    w,
    parentId,
    user,
    name,
    parentId ? "inherit" : "private",
    sort,
  );
  return {
    id: String(r.insertId),
    parentId,
    title: name,
    position: sort,
    revision: "1",
    rights: 4,
  };
}
async function readBlocks(q, p) {
  const rows = await q(
    "SELECT id,parent_block_id parentId,block_type type,content FROM blocks WHERE page_id=? AND deleted_at IS NULL ORDER BY sort_key,id",
    p.id,
  );
  const children = new Map();
  for (const { id, parentId, type, content } of rows) {
    if (!children.has(parentId)) children.set(parentId, []);
    children
      .get(parentId)
      .push({
        id,
        parentId,
        type,
        text: content.text || "",
        checked: !!content.checked,
      });
  }
  const visit = (parent) =>
    (children.get(parent) || []).flatMap((b) => [b, ...visit(b.id)]);
  return visit(null);
}
async function save(ctx, req) {
  const { q } = ctx,
    p = ctx.page(req.params.p, 3);
  match(p, req.get("If-Match"));
  const data = document.parse(req.body);
  const existing = new Set((await readBlocks(q, p)).map((b) => b.id));
  const ids = {},
    stack = [],
    seen = new Set(),
    counts = new Map();
  for (const b of data.blocks) {
    check(
      !seen.has(b.id) && (b.id.startsWith("new-") || existing.has(b.id)),
      422,
      "invalid_block",
    );
    seen.add(b.id);
    const depth = b.parentId ? stack.indexOf(b.parentId) + 1 : 0;
    check((!b.parentId || depth > 0) && depth < 8, 409, "invalid_block_parent");
    stack.splice(depth, stack.length, b.id);
  }
  await q(
    "UPDATE blocks SET deleted_at=NOW(6) WHERE page_id=? AND deleted_at IS NULL",
    p.id,
  );
  for (const b of data.blocks) {
    const parent = ids[b.parentId] || b.parentId;
    const sort = (counts.get(parent) || 0) + 1024;
    counts.set(parent, sort);
    const plain =
      b.type === "code"
        ? b.text
        : b.text
            .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
            .replace(/[*\x60]/g, "");
    const values = [
      parent,
      b.type,
      sort,
      JSON.stringify({ text: b.text, checked: b.checked }),
      plain,
      p.id,
    ];
    if (b.id.startsWith("new-")) {
      const r = await q(
        "INSERT INTO blocks(parent_block_id,block_type,sort_key,content,plain_text,page_id) VALUES(?,?,?,?,?,?)",
        ...values,
      );
      ids[b.id] = String(r.insertId);
    } else
      await q(
        "UPDATE blocks SET parent_block_id=?,block_type=?,sort_key=?,content=?,plain_text=?,deleted_at=NULL WHERE page_id=? AND id=?",
        ...values,
        b.id,
      );
  }
  await q(
    "UPDATE pages SET title=?,revision=revision+1 WHERE id=?",
    data.title,
    p.id,
  );
  return { revision: String(BigInt(p.revision) + 1n), ids, title: data.title };
}
export function pages(route) {
  route("get", "/workspaces/:w/pages", async (ctx) =>
    ctx.pages.filter((p) => ctx.visible(p)).map(ctx.summary),
  );
  route(
    "post",
    "/workspaces/:w/pages",
    (ctx, req) => create(ctx, req.body),
    201,
  );
  route("get", "/workspaces/:w/trash", async (ctx) =>
    ctx.pages
      .filter((p) => p.deleted && ctx.visible(p, true) && ctx.rank(p) >= 4)
      .map(ctx.summary),
  );
  route("get", "/pages/:p", async (ctx, req) => {
    const p = ctx.page(req.params.p);
    const [row] = await ctx.q(
      "SELECT collection_id collectionId,host_page_id hostId FROM collection_rows JOIN collections ON collections.id=collection_id WHERE page_id=?",
      p.id,
    );
    const collections = await ctx.q(
      "SELECT id,name FROM collections WHERE host_page_id=? ORDER BY id",
      p.id,
    );
    return {
      ...ctx.summary(p),
      path: ctx.path(p),
      blocks: await readBlocks(ctx.q, p),
      collections,
      row: row && ctx.visible(ctx.map.get(row.hostId)) ? row : null,
    };
  });
  route("patch", "/pages/:p", save);
  for (const verb of ["trash", "restore"])
    route("post", "/pages/:p/" + verb, async (ctx, req) => {
      const p = ctx.page(req.params.p, 4, true);
      if (!!p.deleted !== (verb === "trash")) {
        await ctx.q(
          "UPDATE pages SET deleted_at=?,revision=revision+1 WHERE id=?",
          verb === "trash" ? new Date() : null,
          p.id,
        );
      }
      return { id: p.id, deleted: verb === "trash" };
    });
  route("post", "/pages/:p/move", async (ctx, req) => {
    const p = ctx.page(req.params.p, 4);
    const { parentId, beforeId, revision } = z
      .object({
        parentId: id.nullable(),
        beforeId: id.nullable().optional(),
        revision: id,
      })
      .parse(req.body);
    match(p, revision);
    if (parentId) ctx.page(parentId, 3);
    else check(ctx.role !== "guest", 403, "insufficient_permission");
    if (beforeId)
      check(ctx.page(beforeId).parentId === parentId, 409, "invalid_sibling");
    if (parentId !== p.parentId)
      check(
        !(await ctx.q("SELECT 1 FROM collection_rows WHERE page_id=?", p.id))
          .length,
        409,
        "row_must_stay_under_database",
      );
    const key = await position(ctx, parentId, beforeId, p.id);
    ctx.preview(
      p,
      () => {
        p.parentId = parentId;
        p.visibility = parentId ? "inherit" : "private";
      },
      req.body.confirmation,
    );
    await ctx.q(
      "UPDATE pages SET parent_id=?,sort_key=?,visibility=?,revision=revision+1 WHERE id=?",
      parentId,
      key,
      p.visibility,
      p.id,
    );
    return {
      id: p.id,
      parentId,
      position: key,
      revision: String(BigInt(p.revision) + 1n),
    };
  });
  route("get", "/workspaces/:w/search", async (ctx, req) => {
    const term = z.string().trim().min(1).max(200).parse(req.query.q);
    const short = [...term].length < 3;
    const offset = req.query.cursor
      ? z.coerce
          .number()
          .int()
          .min(0)
          .max(1000000)
          .parse(Buffer.from(String(req.query.cursor), "base64url").toString())
      : 0;
    const body = short
      ? "NULL"
      : "(SELECT SUBSTRING(plain_text,GREATEST(1,LOCATE(?,plain_text)-48),160) FROM blocks WHERE page_id=p.id AND deleted_at IS NULL AND LOCATE(?,plain_text)>0 LIMIT 1)";
    const rows = await ctx.q(
      "SELECT p.id," +
        body +
        " snippet,LOCATE(?,title) hit FROM pages p WHERE workspace_id=? AND deleted_at IS NULL HAVING hit>0 OR snippet IS NOT NULL ORDER BY (title=?) DESC,(hit>0) DESC,p.id",
      ...(short ? [] : [term, term]),
      term,
      ctx.w,
      term,
    );
    const hits = rows
      .filter((r) => ctx.visible(ctx.map.get(r.id)))
      .slice(offset, offset + 21);
    return {
      short,
      items: hits
        .slice(0, 20)
        .map((r) => ({ ...r, path: ctx.path(ctx.map.get(r.id)) })),
      next:
        hits.length > 20
          ? Buffer.from(String(offset + 20)).toString("base64url")
          : null,
    };
  });
}
