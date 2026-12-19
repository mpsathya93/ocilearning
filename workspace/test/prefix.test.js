import test from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { JSDOM } from "jsdom";
import { setTimeout as delay } from "node:timers/promises";

test("Nginx Folio path serves assets and keeps session and client routes scoped", async (t) => {
  assert.equal(process.env.DISPOSABLE_MYSQL, "yes");
  process.env.FOLIO_PATH = "/folio";
  process.env.NODE_ENV = "production";
  process.env.PUBLIC_ORIGIN = "https://album.backendlab.org";
  const { app } = await import("../server.js");
  const { pool, token, provision } = await import("../db.js");
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(async () => {
    server.close();
    await pool.end();
  });
  const host = "http://127.0.0.1:" + server.address().port;
  const get = (path) => fetch(host + path);
  assert.equal((await get("/login")).status, 404);
  assert.equal((await get("/folio/healthz")).status, 200);
  const html = await (await get("/folio/db/1")).text();
  assert.match(html, /\/folio\/assets\/main.css/);
  const dom = new JSDOM(html, {
    url: process.env.PUBLIC_ORIGIN + "/folio/login",
    runScripts: "outside-only",
  });
  const w = dom.window;
  t.after(() => w.close());
  w.AbortSignal = AbortSignal;
  w.fetch = async (p, opts) => {
    assert.equal(p, "/folio/api/v1/session");
    return fetch(host + p, opts);
  };
  w.eval(
    await (
      await get(w.document.querySelector("script").getAttribute("src"))
    ).text(),
  );
  for (let i = 0; i < 80 && !w.document.querySelector("a"); i++)
    await delay(20);
  assert.ok(w.document.querySelector('a[href="/folio/signup"]'));
  const email = token().slice(0, 16) + "@local.test",
    password = token();
  await provision(email, "Test", password);
  const res = await fetch(host + "/folio/api/v1/login", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Origin: process.env.PUBLIC_ORIGIN,
      "X-Folio": "1",
    },
    body: JSON.stringify({ email, password }),
  });
  assert.equal(res.status, 200);
  const cookie = res.headers.get("set-cookie");
  assert.ok(
    cookie.includes("Path=/folio/") &&
      cookie.includes("Secure") &&
      cookie.includes("HttpOnly"),
  );
});
