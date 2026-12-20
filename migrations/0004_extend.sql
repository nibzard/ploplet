-- The creation time caps how long `extend` can keep a Plop.
ALTER TABLE plops ADD COLUMN created INTEGER NOT NULL DEFAULT 0;
UPDATE plops SET created = expires - 259200000 WHERE expires > 0;
