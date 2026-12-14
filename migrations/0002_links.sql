-- Existing Plops keep their original /p/:id links.
ALTER TABLE plops ADD COLUMN slug TEXT;
CREATE UNIQUE INDEX plops_slug ON plops(slug);
