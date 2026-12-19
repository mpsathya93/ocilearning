import { createHash } from "node:crypto";
import { z } from "zod";
import {
  accountEmail,
  displayName,
  ensureWorkspace,
  passwordHash,
  verify,
  found,
  check,
  id,
  token,
  transaction,
} from "./db.js";

const digest = (value) => createHash("sha256").update(value).digest("hex");
const summary = `SELECT u.id,u.email,u.display_name name,u.created_at createdAt,
 CASE WHEN u.disabled_at IS NOT NULL AND COALESCE(a.state,'approved')='approved'
 THEN 'suspended' ELSE COALESCE(a.state,'approved') END state,
 a.is_admin isAdmin,COALESCE(a.session_version,1) version,
 a.reset_requested_at resetRequestedAt
 FROM users u LEFT JOIN folio_accounts a ON a.user_id=u.id`;

export async function register(input) {
  const { email, name, password } = z
    .object({ email: accountEmail, name: displayName, password: z.string() })
    .strict()
    .parse(input);
  const hash = await passwordHash(password);
  try {
    await transaction(async (q) => {
      const user = await q(
        "INSERT INTO users(email,display_name,password_hash,disabled_at) VALUES(?,?,?,NOW(6))",
        email,
        name,
        hash,
      );
      await q(
        "INSERT INTO folio_accounts(user_id) VALUES(?)",
        String(user.insertId),
      );
    });
  } catch (e) {
    // Repeat submissions never change an existing password or reveal an account.
    if (e.code !== "ER_DUP_ENTRY") throw e;
  }
}

export async function authenticate(input) {
  const { email, password } = input || {};
  check(
    typeof email === "string" &&
      email.length <= 254 &&
      typeof password === "string" &&
      password.length <= 256,
    401,
    "invalid_login",
  );
  const [u] = await transaction((q) =>
    q("SELECT id,password_hash FROM users WHERE email=?", email.trim()),
  );
  check(await verify(password, u?.password_hash), 401, "invalid_login");
  // Verify the hash is still current if the password changed during scrypt.
  const [account] = await transaction((q) =>
    q(
      summary + " WHERE u.id=? AND BINARY u.password_hash=?",
      u.id,
      u.password_hash,
    ),
  );
  check(account, 401, "invalid_login");
  check(account.state === "approved", 403, "account_" + account.state);
  return account;
}

const isAdministrator = (a) => a.isAdmin === 1 || a.isAdmin === "1";
export async function actor(q, s, admin = false) {
  check(s && s.until > Date.now(), 401, "session_expired");
  const [a] = await q(summary + " WHERE u.id=?", s.user);
  check(
    a?.state === "approved" && String(a.version) === s.version,
    401,
    "session_expired",
  );
  check(!admin || isAdministrator(a), 403, "admin_required");
  return {
    id: a.id,
    email: a.email,
    name: a.name,
    isAdmin: isAdministrator(a),
  };
}
async function locked(q, userId) {
  const user = found(
    (
      await q("SELECT id FROM users WHERE id=? FOR UPDATE", id.parse(userId))
    )[0],
  );
  await q(
    "INSERT INTO folio_accounts(user_id,state) VALUES(?,'approved') ON DUPLICATE KEY UPDATE user_id=user_id",
    user.id,
  );
  return (await q(summary + " WHERE u.id=?", user.id))[0];
}
const transitions = {
  approve: ["pending", "approved"],
  reject: ["pending", "rejected"],
  suspend: ["approved", "suspended"],
  reactivate: ["suspended", "approved"],
};
export function adminRoutes(api) {
  api.get("/admin/users", async (req, res) => {
    const users = await transaction(async (q) => {
      await actor(q, req.session, true);
      return q(summary + " ORDER BY u.created_at DESC,u.id DESC");
    });
    res.json(
      users.map(({ version, ...a }) => ({ ...a, isAdmin: isAdministrator(a) })),
    );
  });
  api.post("/admin/users/:id/:action", async (req, res) => {
    const { action, id: userId } = req.params;
    const result = await transaction(async (q) => {
      const admin = await actor(q, req.session, true);
      const target = await locked(q, userId);
      check(
        !isAdministrator(target) && target.id !== admin.id,
        403,
        "protected_admin",
      );
      if (action === "reset") {
        check(
          target.state === "approved" && target.resetRequestedAt,
          409,
          "no_reset_request",
        );
        return issueReset(q, userId);
      }
      check(Object.hasOwn(transitions, action), 404, "not_found");
      const [from, to] = transitions[action];
      check(target.state === from, 409, "reviewed_already");
      if (action === "approve") await ensureWorkspace(q, userId, target.name);
      await q(
        "UPDATE users SET disabled_at=IF(?='approved',NULL,NOW(6)) WHERE id=?",
        to,
        userId,
      );
      await q(
        `UPDATE folio_accounts SET state=?,reviewed_by=?,reviewed_at=NOW(6),
    session_version=session_version+1,reset_requested_at=NULL,reset_digest=NULL,reset_expires=NULL
    WHERE user_id=?`,
        to,
        admin.id,
        userId,
      );
      return { state: to };
    }, true);
    res.json(result);
  });
}
export async function requestReset(email) {
  email = accountEmail.parse(email);
  await transaction(async (q) => {
    const [u] = await q(
      "SELECT id FROM users WHERE email=? AND disabled_at IS NULL FOR UPDATE",
      email,
    );
    if (!u) return;
    const a = await locked(q, u.id);
    if (a.state === "approved" && !isAdministrator(a))
      await q(
        "UPDATE folio_accounts SET reset_requested_at=COALESCE(reset_requested_at,NOW(6)) WHERE user_id=?",
        u.id,
      );
  }, true);
}
async function issueReset(q, userId) {
  const secret = token();
  await q(
    `UPDATE folio_accounts SET reset_requested_at=NULL,reset_digest=?,
 reset_expires=DATE_ADD(NOW(6),INTERVAL 20 MINUTE) WHERE user_id=?`,
    digest(secret),
    userId,
  );
  return { path: "/reset-password#" + secret };
}
export async function adminRecovery(email) {
  return transaction(async (q) => {
    const u = found(
      (
        await q(
          "SELECT id FROM users WHERE email=? FOR UPDATE",
          accountEmail.parse(email),
        )
      )[0],
    );
    const a = await locked(q, u.id);
    check(isAdministrator(a) && a.state === "approved", 403, "admin_required");
    return issueReset(q, u.id);
  }, true);
}
export async function resetPassword(input) {
  const { secret, password } = z
    .object({
      secret: z.string().regex(/^[a-f0-9]{64}$/),
      password: z.string().min(12).max(256),
    })
    .parse(input);
  const key = digest(secret);
  const lookup =
    "SELECT user_id FROM folio_accounts WHERE reset_digest=? AND reset_expires>NOW(6)";
  const [u] = await transaction((q) => q(lookup, key));
  check(u, 422, "invalid_reset");
  const hash = await passwordHash(password);
  await transaction(async (q) => {
    const a = await locked(q, u.user_id);
    check(
      a.state === "approved" &&
        (await q(lookup + " AND user_id=? FOR UPDATE", key, a.id)).length,
      422,
      "invalid_reset",
    );
    await q("UPDATE users SET password_hash=? WHERE id=?", hash, a.id);
    await q(
      `UPDATE folio_accounts SET reset_digest=NULL,reset_expires=NULL,reset_requested_at=NULL,
   session_version=session_version+1 WHERE user_id=?`,
      a.id,
    );
  }, true);
}
