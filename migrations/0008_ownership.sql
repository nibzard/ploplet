-- Ownership, protection and retention of a Plop. Every column is added, so
-- existing rows stay anonymous and the Worker of the previous release can
-- read the table while the new one deploys.
-- owner: the account that owns the Plop. NULL for an anonymous Plop.
-- permanent: 1 when the Plop has no expiry. `expires` then has no meaning.
-- updated: the time of the last publish. The dashboard sorts by it.
-- lock: the salted hash of a password, as JSON. NULL while anyone can read.
-- grants: the identifiers and times of the update keys of the Plop, as JSON.
--   The secret of each key is an HMAC of the Worker secret, so it is not stored.
-- claim: the hash of the claim link in use.
-- claim_until: the time until which cleanup leaves the Plop alone: the end
--   of its claim link, or of its payment hold.
-- hold: the start of a checkout that waits for its payment. The account in
--   `owner` then holds the Plop. A NULL hold with an owner is a kept Plop.
ALTER TABLE plops ADD COLUMN owner TEXT;
ALTER TABLE plops ADD COLUMN permanent INTEGER NOT NULL DEFAULT 0;
ALTER TABLE plops ADD COLUMN updated INTEGER NOT NULL DEFAULT 0;
ALTER TABLE plops ADD COLUMN lock TEXT;
ALTER TABLE plops ADD COLUMN grants TEXT NOT NULL DEFAULT '[]';
ALTER TABLE plops ADD COLUMN claim TEXT;
ALTER TABLE plops ADD COLUMN claim_until INTEGER;
ALTER TABLE plops ADD COLUMN hold INTEGER;
UPDATE plops SET updated = COALESCE(
  (SELECT MAX(committed) FROM plop_versions WHERE plop_versions.id = plops.id),
  created);
CREATE INDEX plops_owner ON plops(owner, updated DESC);
-- A Plop keeps a limited count of versions, and their numbers only grow.
-- SQLite cannot drop a CHECK constraint, so the table is rebuilt.
CREATE TABLE plop_versions_next (
  id TEXT NOT NULL REFERENCES plops(id) ON DELETE CASCADE,
  version INTEGER NOT NULL,
  title TEXT NOT NULL,
  entry TEXT NOT NULL,
  manifest TEXT NOT NULL,
  retry_hash TEXT NOT NULL UNIQUE,
  committed INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY(id, version)
);
INSERT INTO plop_versions_next
  SELECT id,version,title,entry,manifest,retry_hash,committed FROM plop_versions;
DROP TABLE plop_versions;
ALTER TABLE plop_versions_next RENAME TO plop_versions;
