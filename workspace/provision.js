import { pool, provision, inspect } from "./db.js";
try {
  await inspect();
  const w = await provision(
    process.argv[2],
    process.argv[3],
    process.env.WORKSPACE_PASSWORD,
  );
  console.log("Personal workspace", w);
} finally {
  await pool.end();
}
