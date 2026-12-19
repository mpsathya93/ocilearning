import mysql from "mysql2/promise";
import { randomBytes, scrypt, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import { readFile } from "node:fs/promises";
import { z } from "zod";

const env = process.env;
export const pool = mysql.createPool({
  database: env.DB_NAME || "notion_app",
  user: env.DB_USER,
  password: env.DB_PASSWORD,
  host: env.DB_HOST || "localhost",
  port: Number(env.DB_PORT || 3306),
  socketPath: env.DB_SOCKET,
  ssl: env.DB_SOCKET
    ? undefined
    : {
        rejectUnauthorized: true,
        verifyIdentity: true,
        ca: env.DB_CA ? await readFile(env.DB_CA) : undefined,
      },
  connectionLimit: 6,
  supportBigNumbers: true,
  bigNumberStrings: true,
  charset: "utf8mb4",
  timezone: "Z",
});
export async function transaction(fn, write = false) {
  const db = await pool.getConnection();
  const query = async (sql, ...params) => (await db.execute(sql, params))[0];
  try {
    await query("SET time_zone='+00:00'");
    if (write) await query("SET TRANSACTION ISOLATION LEVEL READ COMMITTED");
    await db.beginTransaction();
    const result = await fn(query);
    await db.commit();
    return result;
  } catch (e) {
    await db.rollback();
    throw e;
  } finally {
    db.release();
  }
}
export async function inspect() {
  const schema = await readFile(
    new URL("./notion_schema.sql", import.meta.url),
    "utf8",
  );
  const columns = await transaction((q) =>
    q(
      "SELECT TABLE_NAME t,COLUMN_NAME c FROM information_schema.columns WHERE table_schema=DATABASE()",
    ),
  );
  const present = new Set(columns.map((r) => r.t + "." + r.c));
  for (const [, table, body] of schema.matchAll(
    /CREATE TABLE (\w+) \(([\s\S]*?)\n\) ENGINE/g,
  )) {
    for (const [, col] of body.matchAll(/^  ([a-z_]+) [A-Z]/gm)) {
      if (!present.has(table + "." + col))
        throw Error("Missing column " + table + "." + col);
    }
  }
}
export const id = z
  .string()
  .refine((n) => /^[1-9]\d{0,19}$/.test(n) && BigInt(n) < 2n ** 64n);
export function check(ok, status = 422, code = "invalid_input", field) {
  if (!ok) throw Object.assign(new Error(code), { status, code, field });
}
export const found = (x) => {
  check(x, 404, "not_found");
  return x;
};
export const token = () => randomBytes(32).toString("hex");
const derive = (password, salt) =>
  promisify(scrypt)(password, salt, 64, {
    N: 131072,
    r: 8,
    p: 1,
    maxmem: 160 * 1024 * 1024,
  });
export async function verify(password, hash) {
  const [salt, key] = (hash || "").split(":");
  const candidate = await derive(password, salt || token());
  return !!key && timingSafeEqual(candidate, Buffer.from(key, "hex"));
}
export async function provision(email, name, password) {
  email = z.string().trim().email().max(254).parse(email).toLowerCase();
  name = z.string().trim().min(1).max(160).parse(name);
  z.string().min(12).max(256).parse(password);
  const salt = token(),
    hash = salt + ":" + (await derive(password, salt)).toString("hex");
  return transaction(async (q) => {
    await q(
      "INSERT INTO users(email,display_name,password_hash) VALUES(?,?,?) ON DUPLICATE KEY UPDATE id=id",
      email,
      name,
      hash,
    );
    const [user] = await q(
      "SELECT id,disabled_at FROM users WHERE email=? FOR UPDATE",
      email,
    );
    check(!user.disabled_at, 403, "disabled");
    const [existing] = await q(
      "SELECT id FROM workspaces WHERE created_by=? ORDER BY id LIMIT 1",
      user.id,
    );
    if (existing) return existing.id;
    const w = String(
      (
        await q(
          "INSERT INTO workspaces(name,created_by) VALUES(?,?)",
          name + "’s workspace",
          user.id,
        )
      ).insertId,
    );
    await q(
      "INSERT INTO workspace_members(workspace_id,user_id,member_role) VALUES(?,?,'owner')",
      w,
      user.id,
    );
    return w;
  });
}
