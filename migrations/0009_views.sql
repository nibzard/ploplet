-- The total of browser views of a Plop. It has no reader and no time.
-- Views from before this column are not in the total.
ALTER TABLE plops ADD COLUMN views INTEGER NOT NULL DEFAULT 0;
