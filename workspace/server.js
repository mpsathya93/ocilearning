import express from "express";
import { ZodError } from "zod";
import { pathToFileURL } from "node:url";
import { fileURLToPath } from "node:url";
import { check, inspect, token, transaction, verify } from "./db.js";
import { context, projects } from "./access.js";
import { pages } from "./pages.js";
import { collections } from "./collections.js";

const publicDir = fileURLToPath(new URL("./public/", import.meta.url));
export const app = express();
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
app.use((req, res, next) => {
  res.set({
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "same-origin",
    "Content-Security-Policy":
      "default-src 'self'; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
  });
  next();
});
app.use("/api/v1", api);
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
api.post("/login", async (req, res) => {
  const key = req.ip;
  const limit = attempts.get(key);
  if (!limit || limit.until < Date.now())
    attempts.set(key, { n: 0, until: Date.now() + 60000 });
  check(++attempts.get(key).n <= 15, 429, "try_later");
  const { email, password } = req.body || {};
  check(
    typeof email === "string" &&
      typeof password === "string" &&
      password.length <= 256,
    401,
    "invalid_login",
  );
  const [u] = await transaction((q) =>
    q(
      "SELECT id,password_hash FROM users WHERE email=? AND disabled_at IS NULL",
      email.trim(),
    ),
  );
  check(await verify(password, u?.password_hash), 401, "invalid_login");
  attempts.delete(key);
  sessions.delete(req.sid);
  const sid = token(),
    maxAge = 12 * 3600000;
  sessions.set(sid, { user: u.id, until: Date.now() + maxAge });
  res
    .cookie(cookie, sid, {
      secure: production,
      httpOnly: true,
      sameSite: "strict",
      path: "/",
      maxAge,
    })
    .json({ ok: true });
});
api.post("/logout", (req, res) => {
  sessions.delete(req.sid);
  res.clearCookie(cookie).json({ ok: true });
});
api.use(async (req, res, next) => {
  const s = sessions.get(req.sid);
  check(s && s.until > Date.now(), 401, "session_expired");
  req.user = s.user;
  next();
});
api.get("/session", async (req, res) => {
  const results = await transaction(async (q) => {
    const [user] = await q(
      "SELECT id,display_name name,email FROM users WHERE id=? AND disabled_at IS NULL",
      req.user,
    );
    check(user, 401, "session_expired");
    const workspaces = await q(
      "SELECT id,name,member_role role FROM workspaces JOIN workspace_members ON workspace_id=id WHERE user_id=? AND revoked_at IS NULL ORDER BY id",
      req.user,
    );
    return { user, workspaces, projects };
  });
  res.json(results);
});
function route(method, path, handler, status = 200) {
  api[method](path, async (req, res) => {
    const write = method !== "get";
    const data = await transaction(async (q) => {
      const ctx = await context(q, req.user, req.params, write);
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
  res
    .status(status)
    .json({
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
app.use(express.static(publicDir));
app.get(/^\/(p|db)\/\d+$/, (_, res) => res.sendFile(publicDir + "index.html"));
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
