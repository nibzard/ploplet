CREATE TABLE plops (
  id TEXT PRIMARY KEY,
  write_hash TEXT NOT NULL,
  expires INTEGER NOT NULL
);
CREATE INDEX expiry ON plops(expires);
CREATE TABLE plop_versions (
  id TEXT NOT NULL REFERENCES plops(id) ON DELETE CASCADE,
  version INTEGER NOT NULL CHECK(version BETWEEN 1 AND 10),
  title TEXT NOT NULL,
  entry TEXT NOT NULL,
  manifest TEXT NOT NULL,
  retry_hash TEXT NOT NULL UNIQUE,
  PRIMARY KEY(id, version)
);
CREATE TABLE rate_buckets (
  bucket TEXT PRIMARY KEY,
  hits INTEGER NOT NULL,
  expires INTEGER NOT NULL
);
