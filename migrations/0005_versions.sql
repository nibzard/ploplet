-- The commit time of each version. A newer version hides an older one a
-- few minutes after it commits. Existing rows get 0, so their older
-- versions stop serving at once.
ALTER TABLE plop_versions ADD COLUMN committed INTEGER NOT NULL DEFAULT 0;
