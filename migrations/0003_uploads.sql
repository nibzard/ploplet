-- Staged uploads. A row lets one PUT store one file until it expires.
CREATE TABLE uploads (
  token_hash TEXT PRIMARY KEY,
  id TEXT NOT NULL,
  digest TEXT NOT NULL,
  size INTEGER NOT NULL,
  expires INTEGER NOT NULL
);
CREATE INDEX uploads_id ON uploads(id);
CREATE INDEX uploads_expiry ON uploads(expires);
