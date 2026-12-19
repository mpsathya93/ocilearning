// For a fresh, disposable local instance only. No schema or account changes on a remote server.
import { once } from "node:events";
import { app } from "./server.js";
import { provision, inspect, token, check } from "./db.js";
check(
  process.env.DISPOSABLE_MYSQL === "yes" &&
    process.env.DB_SOCKET &&
    process.env.NODE_ENV !== "production",
);
await inspect();
const email = "demo-" + token().slice(0, 5) + "@folio.test",
  password = token().slice(0, 16);
const w = await provision(email, "Sathya", password, { admin: true });
const server = app.listen(3100, "127.0.0.1");
await once(server, "listening");
let cookie = "";
async function request(path, data, method = "POST", revision) {
  const r = await fetch("http://127.0.0.1:3100/api/v1/" + path, {
    method,
    headers: {
      "Content-Type": "application/json",
      "X-Folio": "1",
      cookie,
      ...(revision ? { "If-Match": revision } : {}),
    },
    body: JSON.stringify(data),
  });
  if (r.headers.has("set-cookie"))
    cookie = r.headers.get("set-cookie").split(";")[0];
  const result = await r.json();
  if (!r.ok) throw Error(result.code);
  return result;
}
await request("login", { email, password });
const host = await request("workspaces/" + w + "/pages", {
  title: "Engineering",
});
const db = await request(
  "pages/" + host.id + "/collections",
  { name: "Projects" },
  "POST",
  "1",
);
const path = "collections/" + db.id;
const { properties } = await request(path, undefined, "GET");
const options = (idx, n) => properties[idx].settings.options[n].id;
const examples = [
  ["ESP32 room monitor", 1, "4000", 12, [0, 1]],
  ["Smart plant watering", 0, "900", 16, [0, 5]],
  ["LED matrix clock", 2, "1650", 8, [1, 3]],
  ["Portable weather station", 1, "3200", 21, [2, 0]],
  ["Wi-Fi power meter", 0, "2250", 27, [6, 4]],
  ["Desk light controller", 2, "1250", 6, [3, 4]],
  ["Workshop dashboard", 1, "2800", 30, [1, 6]],
];
for (const [title, status, cost, day, parts] of examples) {
  const row = await request(path + "/rows", { title }, "POST", "2");
  const values = [
    options(0, status),
    cost,
    new Date(Date.UTC(2027, 0, day)).toISOString(),
    parts.map((n) => options(3, n)),
  ];
  for (const [i, value] of values.entries())
    await request(
      path + "/rows/" + row.id,
      { propertyId: properties[i].id, value },
      "PATCH",
      String(1 + i),
    );
  if (title.startsWith("ESP32")) {
    const blocks = [
      ["h2", "Parts list"],
      ["todo", "Connect sensor"],
      ["todo", "Wire the display"],
      ["code", "void loop() {\n  delay(1000);\n}"],
    ].map(([type, text], i) => ({
      id: "new-" + i,
      parentId: null,
      type,
      text,
      checked: i === 1,
    }));
    await request("pages/" + row.id, { title, blocks }, "PATCH", "5");
  }
}
console.log(
  "Temporary local preview",
  "http://127.0.0.1:3100/db/" + db.id,
  email,
  password,
);
