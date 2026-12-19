import { check, found, id } from "./db.js";
import { createHash } from "node:crypto";
export const shared = process.env.SHARING === "1",
  projects = process.env.PROJECTS !== "0";
export const levels = ["none", "view", "comment", "edit", "manage"];
export function lineage(map, p) {
  const chain = [];
  while (p) {
    check(chain.length < 20, 409, "page_depth_or_cycle");
    chain.unshift(p);
    p = p.parentId ? found(map.get(p.parentId)) : null;
  }
  return chain;
}
export function access(map, p, user, role, grants) {
  let rank = 0;
  for (const a of lineage(map, p)) {
    if (a.visibility !== "inherit")
      rank = shared && a.visibility === "workspace" && role !== "guest" ? 1 : 0;
    if (a.creator === user) rank = 4;
    if (shared)
      rank = Math.max(rank, levels.indexOf(grants.get(a.id + ":" + user)));
  }
  return rank;
}
export async function context(q, user, params, write) {
  let w = params.w;
  if (params.p)
    w = found(
      (
        await q(
          "SELECT workspace_id w FROM pages WHERE id=?",
          id.parse(params.p),
        )
      )[0],
    ).w;
  if (params.c)
    w = found(
      (
        await q(
          "SELECT workspace_id w FROM collections WHERE id=?",
          id.parse(params.c),
        )
      )[0],
    ).w;
  id.parse(w);
  if (write)
    found((await q("SELECT id FROM workspaces WHERE id=? FOR UPDATE", w))[0]);
  const members = await q(
    "SELECT user_id id,member_role role,display_name name FROM workspace_members JOIN users ON users.id=user_id WHERE workspace_id=? AND revoked_at IS NULL AND disabled_at IS NULL",
    w,
  );
  const { role } = found(members.find((m) => m.id === user));
  const pages = await q(
    "SELECT id,title,parent_id parentId,created_by creator,visibility,revision,sort_key position,deleted_at deleted FROM pages WHERE workspace_id=? ORDER BY sort_key,id",
    w,
  );
  const map = new Map(pages.map((p) => [p.id, p]));
  const grants = new Map(
    shared
      ? (await q("SELECT * FROM page_permissions WHERE workspace_id=?", w)).map(
          (g) => [g.page_id + ":" + g.user_id, g.access_level],
        )
      : [],
  );
  const rank = (p) => access(map, p, user, role, grants);
  const visible = (p, trash = false) =>
    !!rank(p) && lineage(map, p).every((a) => !a.deleted || (trash && a === p));
  function page(key, min = 1, trash = false) {
    const p = found(map.get(id.parse(key)));
    found(visible(p, trash));
    check(rank(p) >= min, 403, "insufficient_permission");
    return p;
  }
  const summary = (p) => ({
    id: p.id,
    title: p.title,
    revision: p.revision,
    position: p.position,
    rights: rank(p),
    parentId: p.parentId && visible(map.get(p.parentId)) ? p.parentId : null,
  });
  const path = (p) =>
    lineage(map, p)
      .filter((a) => visible(a))
      .map(summary);
  // Compare every affected user's before/after rights, including inherited descendants.
  function preview(root, change, confirmation) {
    const affected = pages.filter((p) => lineage(map, p).includes(root));
    function matrix() {
      return members.map((m) =>
        affected.map((p) => access(map, p, m.id, m.role, grants)),
      );
    }
    const before = matrix();
    change();
    const after = matrix();
    if (!shared) return;
    const changes = members.flatMap((m, i) => {
      const wider = after[i].filter((n, j) => n > before[i][j]).length;
      const reduced = after[i].filter((n, j) => n < before[i][j]).length;
      return wider || reduced ? [{ name: m.name, wider, reduced }] : [];
    });
    const proof = createHash("sha256")
      .update(JSON.stringify([members, affected, before, after]))
      .digest("hex");
    if (changes.length && confirmation !== proof)
      throw Object.assign(Error(), {
        status: 409,
        code: "confirm_access",
        changes,
        proof,
      });
  }
  return {
    q,
    w,
    user,
    members,
    role,
    pages,
    map,
    rank,
    visible,
    page,
    summary,
    path,
    grants,
    preview,
  };
}
export function match(p, revision) {
  check(
    p.revision === String(revision || "").replace(/^"|"$/g, ""),
    412,
    "stale_revision",
  );
}
export async function position(ctx, parentId, beforeId, except) {
  const siblings = ctx.pages.filter(
    (p) => p.parentId === parentId && p.id !== except,
  );
  const i = beforeId
    ? siblings.findIndex((p) => p.id === beforeId)
    : siblings.length;
  check(i >= 0, 409, "invalid_sibling");
  const left = i ? BigInt(siblings[i - 1].position) : 0n;
  if (!beforeId) return String(left + 1024n);
  const right = BigInt(siblings[i].position);
  if (right - left > 1n) return String((right + left) / 2n);
  for (const [j, p] of siblings.entries()) {
    p.position = String((j + (j >= i ? 2 : 1)) * 1024);
    await ctx.q("UPDATE pages SET sort_key=? WHERE id=?", p.position, p.id);
  }
  return String((i + 1) * 1024);
}
