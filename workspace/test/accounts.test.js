import test from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { readFile } from "node:fs/promises";
import { setTimeout as pause } from "node:timers/promises";
import { JSDOM } from "jsdom";
import { pool, inspect, provision, transaction, token } from "../db.js";
import { adminRecovery } from "../accounts.js";
import { app } from "../server.js";

const creds = () => ({
  email: token().slice(0, 14) + "@local.test",
  password: token(),
  name: "New user",
});
test("Folio account lifecycle", async (t) => {
  assert.equal(process.env.DISPOSABLE_MYSQL, "yes");
  await inspect();
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  const url = "http://127.0.0.1:" + server.address().port;
  t.after(async () => {
    server.close();
    await pool.end();
  });
  function client() {
    let cookie = "";
    async function request(path, opts = {}) {
      const res = await fetch(url + path, {
        ...opts,
        headers: { ...opts.headers, cookie, Origin: url },
      });
      if (res.headers.has("set-cookie"))
        cookie = res.headers.get("set-cookie").split(";")[0];
      return res;
    }
    async function call(path, body, status = 200) {
      const res = await request("/api/v1/" + path, {
        method: body ? "POST" : "GET",
        body: body ? JSON.stringify(body) : undefined,
        headers: { "Content-Type": "application/json", "X-Folio": "1" },
      });
      const data = await res.json();
      assert.equal(res.status, status, path + " " + (data.code || ""));
      return data;
    }
    return { call, request };
  }
  const owner = creds(),
    user = creds(),
    admin = client(),
    guest = client(),
    other = client();
  const w = await provision(owner.email, owner.name, owner.password, {
    admin: true,
  });
  assert.equal(
    await provision(owner.email, owner.name, owner.password, { admin: true }),
    w,
  );
  await assert.rejects(
    provision(owner.email, owner.name, token(), { admin: true }),
  );
  await admin.call("login", owner);
  const session = await admin.call("session");
  assert.equal(session.user.isAdmin, true);
  const users = "admin/users";
  const legacy = creds(),
    legacyClient = client();
  await provision(legacy.email, legacy.name, legacy.password);
  await legacyClient.call("login", legacy);
  assert.equal((await legacyClient.call("session")).user.isAdmin, false);
  await legacyClient.call(users, null, 403);
  const lookup = async (email) =>
    (await admin.call(users)).find((u) => u.email === email);
  const count = async (id) =>
    (
      await transaction((q) =>
        q("SELECT id FROM workspaces WHERE created_by=?", id),
      )
    ).length;
  await guest.call(users, null, 401);
  await guest.call("signup", { ...user, isAdmin: true }, 422);
  await guest.call("signup", { ...user, password: "weak" }, 422);
  assert.equal(
    (await guest.request("/api/v1/signup", { method: "POST" })).status,
    403,
  );
  await guest.call("signup", user, 202);
  await guest.call("signup", { ...user, password: token() }, 202);
  const pending = await lookup(user.email);
  assert.equal(pending.state, "pending");
  assert.equal(pending.isAdmin, false);
  assert.equal(await count(pending.id), 0);
  await assert.rejects(provision(user.email, user.name, user.password));
  const target = users + "/" + pending.id + "/";
  await guest.call("login", { ...user, password: token() }, 401);
  assert.equal((await guest.call("login", user, 403)).code, "account_pending");
  await guest.call("session", null, 401);
  const results = await Promise.all(
    [1, 2].map(() =>
      admin.request("/api/v1/" + target + "approve", {
        method: "POST",
        headers: { "X-Folio": "1" },
      }),
    ),
  );
  assert.deepEqual(
    results.map((r) => r.status).sort(),
    [200, 409],
    (await Promise.all(results.map((r) => r.json())))
      .map((r) => r.code || r.state)
      .join(","),
  );
  assert.equal(await count(pending.id), 1);
  await guest.call("login", user);
  const approved = await guest.call("session");
  assert.equal(approved.workspaces[0].role, "owner");
  await guest.call(users, null, 403);
  await guest.call(target + "suspend", {}, 403);
  await admin.call(users + "/" + session.user.id + "/suspend", {}, 403);
  const pages = "workspaces/" + approved.workspaces[0].id + "/pages";
  await guest.call(pages, { title: "Personal" }, 201);
  await admin.call(pages, null, 404);
  await admin.call(target + "suspend", {});
  await guest.call(pages, null, 401);
  assert.equal(
    (await other.call("login", user, 403)).code,
    "account_suspended",
  );
  await admin.call(target + "reactivate", {});
  await guest.call("session", null, 401);
  await guest.call("login", user);
  assert.equal((await guest.call(pages))[0].title, "Personal");
  await guest.call("forgot-password", { email: creds().email }, 202);
  await admin.call(target + "reset", {}, 409);
  const replacement = token();
  async function issue() {
    await guest.call("forgot-password", { email: user.email }, 202);
    const r = await admin.call(target + "reset", {});
    return { secret: r.path.split("#")[1], password: replacement };
  }
  const expired = await issue();
  await transaction((q) =>
    q(
      "UPDATE folio_accounts SET reset_expires=NOW(6) WHERE user_id=?",
      pending.id,
    ),
  );
  await other.call("reset-password", expired, 422);
  const link = await issue();
  await other.call("reset-password", link);
  await other.call("reset-password", link, 422);
  await guest.call(pages, null, 401);
  await other.call("login", user, 401);
  await other.call("login", { ...user, password: replacement });
  const rejected = creds();
  await guest.call("signup", rejected, 202);
  const id = (await lookup(rejected.email)).id;
  await admin.call(users + "/" + id + "/reject", {});
  assert.equal(
    (await guest.call("login", rejected, 403)).code,
    "account_rejected",
  );
  assert.equal(await count(id), 0);
  await admin.call(users + "/" + id + "/reactivate", {}, 409);
  await assert.rejects(adminRecovery(user.email));
  const appScript = await readFile("public/assets/main.js", "utf8");
  async function render(browser, path) {
    const res = await browser.request(path);
    assert.equal(res.status, 200);
    const dom = new JSDOM(await res.text(), {
      url: url + path,
      runScripts: "outside-only",
      pretendToBeVisual: true,
    });
    const win = dom.window,
      d = win.document;
    t.after(() => win.close());
    win.fetch = browser.request;
    win.AbortSignal = AbortSignal;
    win.HTMLDialogElement.prototype.showModal = function () {
      this.open = true;
    };
    win.HTMLDialogElement.prototype.close = function () {
      this.open = false;
    };
    win.HTMLElement.prototype.scrollTo = () => {};
    win.eval(appScript);
    async function wait(fn) {
      for (let i = 0; i < 150; i++) {
        const result = fn();
        if (result) return result;
        await pause(20);
      }
      throw Error(
        "Timed out on " +
          path +
          " " +
          d.querySelector("[role=alert]")?.textContent,
      );
    }
    async function click(text, root = d) {
      const b = await wait(() =>
        [...root.querySelectorAll("button")].find(
          (b) => !b.disabled && b.textContent.trim() === text,
        ),
      );
      b.click();
    }
    async function fill(data) {
      for (const [k, v] of Object.entries(data)) {
        const input = await wait(() =>
          d.querySelector("input[name=" + k + "]"),
        );
        input.value = v;
      }
    }
    return { d, wait, click, fill };
  }
  const applicant = client(),
    account = creds();
  const signup = await render(applicant, "/signup");
  await signup.fill({ ...account, confirm: account.password });
  await signup.click("Request access");
  await signup.wait(() =>
    signup.d.body.textContent.includes("Pending approval"),
  );
  const approvals = await render(admin, "/admin/approvals");
  const row = await approvals.wait(() =>
    [...approvals.d.querySelectorAll(".person")].find((el) =>
      el.textContent.includes(account.email),
    ),
  );
  await approvals.click("Approve", row);
  await approvals.click("Approve account");
  await approvals.wait(() =>
    approvals.d.querySelector("[role=status]")?.textContent.includes("Active"),
  );
  const login = await render(applicant, "/login");
  await login.fill({ email: account.email, password: account.password });
  await login.click("Sign in");
  await login.wait(() =>
    login.d.body.textContent.includes("Create your first page"),
  );
  const denied = await render(applicant, "/admin/users");
  await denied.wait(() =>
    denied.d.body.textContent.includes("Administrator access required"),
  );
  const forgot = await render(client(), "/forgot-password");
  await forgot.fill({ email: account.email });
  await forgot.click("Request password reset");
  await forgot.wait(() =>
    forgot.d.body.textContent.includes("Request received"),
  );
  const dashboard = await render(admin, "/admin/users");
  const person = await dashboard.wait(() =>
    [...dashboard.d.querySelectorAll(".person")].find((el) =>
      el.textContent.includes(account.email),
    ),
  );
  await dashboard.click("Create reset link", person);
  await dashboard.click("Generate private link");
  const privateLink = await dashboard.wait(
    () => dashboard.d.querySelector('[aria-label="Private reset link"]')?.value,
  );
  const reset = await render(client(), privateLink.slice(url.length));
  const newPassword = token();
  await reset.fill({ password: newPassword, confirm: newPassword });
  await reset.click("Save new password");
  await reset.wait(() => reset.d.body.textContent.includes("Password updated"));
  await applicant.call("session", null, 401);
  await client().call("login", { email: account.email, password: newPassword });
  const recovery = await adminRecovery(owner.email);
  await other.call("reset-password", {
    secret: recovery.path.split("#")[1],
    password: token(),
  });
  await admin.call(users, null, 401);
});
