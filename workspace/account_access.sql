-- Run once in the existing Folio schema. Existing users without a row remain active.
CREATE TABLE IF NOT EXISTS folio_accounts (
  user_id BIGINT UNSIGNED PRIMARY KEY,
  state ENUM('pending','approved','rejected','suspended') NOT NULL DEFAULT 'pending',
  is_admin BOOLEAN NOT NULL DEFAULT FALSE,
  session_version BIGINT UNSIGNED NOT NULL DEFAULT 1,
  reviewed_by BIGINT UNSIGNED,
  reviewed_at DATETIME(6),
  reset_requested_at DATETIME(6),
  reset_digest CHAR(64) CHARACTER SET ascii COLLATE ascii_bin UNIQUE,
  reset_expires DATETIME(6),
  KEY by_state (state,user_id),
  FOREIGN KEY (user_id) REFERENCES users(id),
  FOREIGN KEY (reviewed_by) REFERENCES users(id)
) ENGINE=InnoDB;
