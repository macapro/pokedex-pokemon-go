CREATE TABLE IF NOT EXISTS user_accounts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  username TEXT NOT NULL COLLATE NOCASE UNIQUE,
  password_salt TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  privacy_consent_at TEXT NOT NULL,
  privacy_policy_version TEXT NOT NULL,
  failed_attempts INTEGER NOT NULL DEFAULT 0,
  failed_window INTEGER NOT NULL DEFAULT 0,
  locked_until INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS user_owned_pokemon (
  user_id INTEGER NOT NULL REFERENCES user_accounts(id) ON DELETE CASCADE,
  pokemon_id INTEGER NOT NULL REFERENCES pokemon(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (user_id, pokemon_id)
);

CREATE INDEX IF NOT EXISTS idx_user_owned_pokemon_user
  ON user_owned_pokemon(user_id);
