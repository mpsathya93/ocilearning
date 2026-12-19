import express from "express";
import { ZodError } from "zod";
import { pathToFileURL } from "node:url";
import { fileURLToPath } from "node:url";
import { readFileSync } from "node:fs";
import { check, inspect, token, transaction } from "./db.js";
import {
  register,
  authenticate,
  actor,
  adminRoutes,
  requestReset,
  resetPassword,
} from "./accounts.js";
import { context, projects } from "./access.js";
import { pages } from "./pages.js";
import { collections } from "./collections.js";

const publicDir = fileURLToPath(new URL("./public/", import.meta.url));
export const app = express();
const prefix = process.env.FOLIO_PATH || "";
check(["", "/folio"].includes(prefix), 500, "invalid_folio_path");
const site = express.Router();
const index = readFileSync(publicDir + "index.html", "utf8").replaceAll(
  '"/assets/',
  '"' + prefix + "/assets/",
);
const api = express.Router();
const sessions = new Map(),
  attempts = new Map();
const production = process.env.NODE_ENV === "production";
const cookie = "folio";
setInterval(() => {
  for (const [key, s] of sessions)
    if (s.until < Date.now()) sessions.delete(key);
  for (const [key, s] of attempts)
    if (s.until < Date.now()) attempts.delete(key);
}, 60000).unref();
app.disable("x-powered-by");
if (production) app.set("trust proxy", "loopback");
app.use((req, res, next) => {
  res.set({
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "same-origin",
    "Content-Security-Policy":
      "default-src 'self'; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
  });
  next();
});
app.use(prefix || "/", site);
site.get("/healthz", async (_, res) => {
  res.set("Cache-Control", "no-store");
  try {
    await transaction((q) => q("SELECT user_id FROM folio_accounts LIMIT 1"));
    res.json({ ok: true, release: process.env.FOLIO_RELEASE || "development" });
  } catch {
    res.status(503).json({ ok: false });
  }
});
site.use("/api/v1", api);
api.use((req, res, next) => {
  req.requestId = token().slice(0, 16);
  res.set("Cache-Control", "no-store");
  const start = Date.now();
  res.on("finish", () =>
    console.info(
      JSON.stringify({
        requestId: req.requestId,
        event: req.route?.path,
        status: res.statusCode,
        ms: Date.now() - start,
      }),
    ),
  );
  if (req.method !== "GET") {
    check(
      req.get("X-Folio") === "1" && req.get("sec-fetch-site") !== "cross-site",
      403,
      "csrf",
    );
    const origin = req.get("origin");
    check(
      !origin ||
        origin === (process.env.PUBLIC_ORIGIN || "http://" + req.get("host")),
      403,
      "origin",
    );
  }
  req.sid = req.headers.cookie?.match(
    /(?:^|; *)folio=([0-9a-f]{64})(?:;|$)/,
  )?.[1];
  next();
});
api.use(express.json({ limit: "3mb" }));
function limit(req, scope, max) {
  const key = scope + ":" + req.ip;
  if (!attempts.has(key) || attempts.get(key).until < Date.now())
    attempts.set(key, { n: 0, until: Date.now() + 60000 });
  check(++attempts.get(key).n <= max, 429, "try_later");
  return key;
}
api.post("/signup", async (req, res) => {
  limit(req, "signup", 8);
  await register(req.body);
  res.status(202).json({ ok: true });
});
api.post("/forgot-password", async (req, res) => {
  limit(req, "forgot", 8);
  await requestReset(req.body?.email);
  res.status(202).json({ ok: true });
});
api.post("/reset-password", async (req, res) => {
  limit(req, "reset", 8);
  await resetPassword(req.body);
  res.json({ ok: true });
});
api.post("/login", async (req, res) => {
  const key = limit(req, "login", 15);
  const u = await authenticate(req.body);
  attempts.delete(key);
  sessions.delete(req.sid);
  const sid = token(),
    maxAge = 12 * 3600000;
  sessions.set(sid, {
    user: u.id,
    version: String(u.version),
    until: Date.now() + maxAge,
  });
  res
    .cookie(cookie, sid, {
      secure: production,
      httpOnly: true,
      sameSite: "strict",
      path: prefix + "/",
      maxAge,
    })
    .json({ ok: true });
});
api.post("/logout", (req, res) => {
  sessions.delete(req.sid);
  res.clearCookie(cookie, { path: prefix + "/" }).json({ ok: true });
});
api.use(async (req, res, next) => {
  const s = sessions.get(req.sid);
  check(s && s.until > Date.now(), 401, "session_expired");
  req.session = s;
  next();
});
adminRoutes(api);
api.get("/session", async (req, res) => {
  const results = await transaction(async (q) => {
    const user = await actor(q, req.session);
    const workspaces = await q(
      "SELECT id,name,member_role role FROM workspaces JOIN workspace_members ON workspace_id=id WHERE user_id=? AND revoked_at IS NULL ORDER BY id",
      user.id,
    );
    return { user, workspaces, projects };
  });
  res.json(results);
});
function route(method, path, handler, status = 200) {
  api[method](path, async (req, res) => {
    const write = method !== "get";
    const data = await transaction(async (q) => {
      const user = await actor(q, req.session);
      const ctx = await context(q, user.id, req.params, write);
      return handler(ctx, req);
    }, write);
    res.status(status).json(data);
  });
}
pages(route);
collections(route);
api.use((req, res) => {
  check(false, 404, "not_found");
});
api.use((e, req, res, next) => {
  const invalid = e instanceof ZodError,
    dup = e.code === "ER_DUP_ENTRY";
  const status = invalid ? 422 : dup ? 409 : e.status || 500;
  if (status >= 500) console.error(req.requestId, e.code || e.name);
  res.status(status).json({
    code: invalid
      ? "invalid_input"
      : dup
        ? "duplicate_name"
        : status >= 500
          ? "internal_error"
          : e.code || "invalid_request",
    requestId: req.requestId,
    field: invalid ? e.issues[0].path.join(".") : e.field,
    proof: e.proof,
    changes: e.changes,
  });
});
site.use("/assets", express.static(publicDir + "assets"));
site.get(
  [
    "/",
    /^\/(p|db)\/\d+$/,
    "/login",
    "/signup",
    "/pending",
    "/forgot-password",
    "/reset-password",
    "/admin/users",
    "/admin/approvals",
  ],
  (_, res) => res.set("Cache-Control", "no-cache").type("html").send(index),
);
if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  await inspect();
  if (production)
    check(
      process.env.PUBLIC_ORIGIN?.startsWith("https://"),
      500,
      "https_origin_required",
    );
  const port = Number(process.env.PORT || 3100);
  app.listen(port, "127.0.0.1", () =>
    console.log("Folio on http://127.0.0.1:" + port),
  );
}
