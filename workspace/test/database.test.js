import test from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { app } from "../server.js";
import { pool, inspect, provision, token } from "../db.js";
import { visibleRows } from "../client/views.js";

test("private project databases", async (t) => {
  assert.equal(
    process.env.DISPOSABLE_MYSQL,
    "yes",
    "Use a disposable instance",
  );
  await inspect();
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(async () => {
    server.close();
    await pool.end();
  });
  let cookie = "";
  async function call(method, path, body, rev, status = 200) {
    const res = await fetch(
      "http://127.0.0.1:" + server.address().port + "/api/v1/" + path,
      {
        method,
        headers: {
          cookie,
          "X-Folio": "1",
          "Content-Type": "application/json",
          ...(rev ? { "If-Match": rev } : {}),
        },
        body: JSON.stringify(body),
      },
    );
    if (res.headers.get("set-cookie"))
      cookie = res.headers.get("set-cookie").split(";")[0];
    const data = await res.json();
    assert.equal(res.status, status, path + JSON.stringify(data));
    return data;
  }
  const email = token().slice(0, 16) + "@local.test",
    password = token();
  const w = await provision(email, "Tester", password);
  assert.equal(await provision(email, "Tester", password), w);
  await call("POST", "login", { email, password });
  await call("GET", "session");
  const root = "workspaces/" + w;
  const p = await call(
    "POST",
    root + "/pages",
    { title: "Engineering" },
    null,
    201,
  );
  const { id } = await call(
    "POST",
    "pages/" + p.id + "/collections",
    { name: "Projects" },
    "1",
    201,
  );
  const db = "collections/" + id;
  const add = (title) => call("POST", db + "/rows", { title }, "2", 201);
  const a = await add("ESP32 room monitor"),
    b = await add("Other");
  const data = await call("GET", db);
  const [status, budget] = data.properties;
  const [todo, doing, done] = status.settings.options;
  const set = (row, propertyId, value, rev, code) =>
    call("PATCH", db + "/rows/" + row.id, { propertyId, value }, rev, code);
  await set(a, status.id, doing.id, "1");
  await set(a, budget.id, 4000, "2");
  await set(b, budget.id, "900", "1");
  const blocks = [
    {
      id: "new-a",
      text: "Connect sensor தமிழ் 🌿",
      checked: true,
      type: "todo",
      parentId: null,
    },
    { id: "new-b", text: "  x = 1;", type: "code", parentId: null },
  ];
  const doc = "pages/" + a.id;
  const edit = { title: a.title, blocks };
  await call("PATCH", doc, edit, "3");
  await call("PATCH", doc, edit, "3", 412);
  await call(
    "PATCH",
    doc,
    { ...edit, blocks: [{ ...blocks[0], parentId: "9999999" }] },
    "4",
    409,
  );
  await set(a, status.id, done.id, "4");
  await set(a, "9999999", "invalid", "5", 422);
  await set(a, status.id, "invalid", "5", 422);
  const fresh = await call("GET", db);
  assert.equal(visibleRows(fresh, { sort: budget.id })[0].id, b.id);
  assert.equal(
    visibleRows(fresh, {
      filters: [{ property: status.id, op: "is", value: doing.id }],
    }).length,
    0,
  );
  assert.equal(fresh.rows[0].cells[status.id], done.id);
  assert.equal((await call("GET", doc)).blocks[1].text, blocks[1].text);
  assert.equal(
    (await call("GET", root + "/search?q=sensor")).items[0].id,
    a.id,
  );
  await call(
    "PATCH",
    db,
    { action: "addProperty", data: { name: "Ready", type: "checkbox" } },
    "2",
  );
  const ready = (await call("GET", db)).properties.at(-1);
  await set(a, ready.id, false, "5");
  await set(a, budget.id, 0, "6");
  await set(a, status.id, null, "7");
  const row = (await call("GET", db)).rows[0];
  assert.equal(row.cells[ready.id], false);
  assert.equal(Number(row.cells[budget.id]), 0);
  assert.equal(row.cells[status.id], undefined);
  await call(
    "POST",
    doc + "/move",
    { revision: "8", parentId: null },
    null,
    409,
  );
  await call("POST", doc + "/trash", {});
  await call("POST", "pages/" + p.id + "/trash", {});
  await call("GET", db, undefined, null, 404);
  await call("POST", "pages/" + p.id + "/restore", {});
  assert.equal((await call("GET", db)).rows.length, 1);
  await call("POST", doc + "/restore", {});
  const other = token().slice(0, 16) + "@local.test";
  await provision(other, "Other", password);
  await call("POST", "login", { email: other, password });
  await call("GET", db, undefined, null, 404);
  await call("GET", doc, undefined, null, 404);
});
