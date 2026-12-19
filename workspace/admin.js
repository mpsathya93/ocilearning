import { pool, inspect, provision } from "./db.js";
import { adminRecovery } from "./accounts.js";
try {
  await inspect();
  const {
    FOLIO_ADMIN_EMAIL: email,
    FOLIO_ADMIN_PASSWORD: password,
    FOLIO_ADMIN_NAME: name = "Administrator",
  } = process.env;
  if (!email) throw Error("Set FOLIO_ADMIN_EMAIL first");
  if (process.argv[2] === "recover") {
    const { path } = await adminRecovery(email);
    console.log(
      "Private reset link, expires in 20 minutes:",
      new URL(
        (process.env.FOLIO_PATH || "") + path,
        process.env.PUBLIC_ORIGIN ||
          "http://127.0.0.1:" + (process.env.PORT || 3100),
      ).href,
    );
  } else {
    if (!password) throw Error("Set FOLIO_ADMIN_PASSWORD first");
    await provision(email, name, password, { admin: true });
    console.log("Administrator ready.");
  }
} finally {
  await pool.end();
}
