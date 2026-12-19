import test from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { readFile } from "node:fs/promises";
import { setTimeout as pause } from "node:timers/promises";
import { JSDOM } from "jsdom";
import { app } from "../server.js";
import { pool, inspect, provision, token } from "../db.js";

test("workspace UI renders and persists a project across views", async (t) => {
  assert.equal(process.env.DISPOSABLE_MYSQL, "yes");
  await inspect();
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  const url = "http://127.0.0.1:" + server.address().port;
  const dom = new JSDOM(await readFile("public/index.html", "utf8"), {
    url,
    runScripts: "outside-only",
    pretendToBeVisual: true,
  });
  t.after(async () => {
    dom.window.close();
    server.close();
    await pool.end();
  });
  const w = dom.window,
    d = w.document;
  w.HTMLDialogElement.prototype.showModal = function () {
    this.open = true;
  };
  w.HTMLDialogElement.prototype.close = function () {
    this.open = false;
  };
  w.HTMLElement.prototype.scrollTo = w.HTMLElement.prototype.scrollIntoView =
    () => {};
  w.AbortSignal = AbortSignal;
  let cookie = "";
  w.fetch = async (path, options) => {
    const res = await fetch(url + path, {
      ...options,
      headers: { ...options.headers, cookie, Origin: url },
    });
    if (res.headers.get("set-cookie"))
      cookie = res.headers.get("set-cookie").split(";")[0];
    return res;
  };
  const email = token().slice(0, 16) + "@local.test",
    password = token();
  await provision(email, "Reviewer", password);
  w.eval(await readFile("public/assets/main.js", "utf8"));
  async function wait(fn) {
    for (let i = 0; i < 150; i++) {
      const el = fn();
      if (el) return el;
      await pause(20);
    }
    throw Error("UI timeout " + d.body.textContent.slice(-700));
  }
  const button = (name) =>
    wait(() =>
      [...d.querySelectorAll("button")].find(
        (el) =>
          !el.disabled &&
          (el.textContent.trim() === name ||
            el.getAttribute("aria-label") === name),
      ),
    );
  async function click(name) {
    (await button(name)).click();
    await pause(25);
  }
  async function type(selector, text) {
    const el = await wait(() => d.querySelector(selector));
    Object.getOwnPropertyDescriptor(
      Object.getPrototypeOf(el),
      "value",
    ).set.call(el, text);
    el.dispatchEvent(
      new w.Event(el.tagName === "SELECT" ? "change" : "input", {
        bubbles: true,
      }),
    );
    await pause(20);
  }
  await type("[name=email]", email);
  await type("[name=password]", password);
  await click("Sign in");
  await click("New database");
  await click("Create database");
  await click("New");
  await type("dialog input", "Test monitor");
  await click("Create row");
  await click("Test monitor · Status");
  await click("In progress");
  await wait(
    () =>
      d.querySelector("tbody .cell:not(:disabled)")?.textContent ===
      "In progress",
  );
  await click("Board");
  await click("Move to");
  await click("Done");
  await wait(() =>
    [...d.querySelectorAll(".board>div")].some(
      (el) =>
        el.textContent.startsWith("Done") &&
        el.querySelector("section[draggable=true]"),
    ),
  );
  await click("Table");
  await wait(() => d.querySelector("tbody")?.textContent.includes("Done"));
  await click("New view");
  await type("dialog input", "In flight");
  await click("Add filter");
  await type(
    '[aria-label="Filter property"]',
    d.querySelector('[aria-label="Filter property"] option:nth-child(2)').value,
  );
  await type(
    '[aria-label="Filter value"]',
    d.querySelector('[aria-label="Filter value"] option:nth-child(3)').value,
  );
  await click("Save");
  await wait(() => d.querySelector(".selected")?.textContent === "In flight");
  assert.equal(d.querySelectorAll("tbody tr").length, 0);
  await click("Table");
  await click("Test monitor");
  await click("Done");
  await click("Not started");
  await wait(() =>
    d.querySelector(".properties")?.textContent.includes("Not started"),
  );
  await type(".editor textarea", "hello தமிழ்");
  await wait(
    () =>
      d.querySelector(".rich") ||
      d.querySelector(".editor textarea")?.value === "hello தமிழ்",
  );
  await click("Projects");
  await wait(() => d.querySelector(".database"));
  await click("Test monitor");
  await wait(() => d.querySelector(".rich")?.textContent === "hello தமிழ்");
  await wait(() =>
    d.querySelector(".properties")?.textContent.includes("Not started"),
  );
});
